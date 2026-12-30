import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SchedulerRegistry } from '@nestjs/schedule';
import { CronJob } from 'cron';
import { DataSource, QueryRunner } from 'typeorm';
import { OrderLifecycleService } from './order-lifecycle.service';

const JOB_NAME = 'reservation-expiry';
const DEFAULT_CRON = '*/1 * * * *';
const DEFAULT_BATCH_SIZE = 100;
const MAX_BATCH_SIZE = 1_000;
const DEFAULT_MAX_SELECTED_PER_RUN = 500;
const MAX_SELECTED_PER_RUN = 10_000;
const ADVISORY_LOCK_NAMESPACE = 43_116;
const ADVISORY_LOCK_RESOURCE = 16;

export interface ReservationExpiryRunMetric {
  metric: 'reservation_expiry.released_per_run';
  selectedCount: number;
  releasedCount: number;
  blockedByPaymentCount: number;
  failedCount: number;
  oldestPendingReservation: string | null;
  batchSize: number;
  maxSelectedPerRun: number;
  maxSelectedReached: boolean;
  durationMs: number;
  skippedConcurrentRun: boolean;
}

@Injectable()
export class ReservationExpiryProcessor
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger(ReservationExpiryProcessor.name);

  constructor(
    private readonly lifecycle: OrderLifecycleService,
    private readonly dataSource: DataSource,
    private readonly config: ConfigService,
    private readonly schedulerRegistry: SchedulerRegistry,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.isEnabled()) {
      this.logger.warn(
        JSON.stringify({
          event: 'reservation_expiry.scheduler_disabled',
          job: JOB_NAME,
        }),
      );
      return;
    }

    const cronExpression =
      this.config.get<string>('RESERVATION_EXPIRY_CRON')?.trim() ||
      DEFAULT_CRON;
    // CronJob validates the configured expression here, so a broken production
    // schedule fails startup instead of silently disabling reservation cleanup.
    const job = CronJob.from({
      cronTime: cronExpression,
      onTick: async () => {
        await this.processExpiredReservations();
      },
      start: false,
      waitForCompletion: true,
      name: JOB_NAME,
      errorHandler: (error: unknown) => {
        this.logger.error(
          JSON.stringify({
            event: 'reservation_expiry.run_failed',
            error:
              error instanceof Error
                ? error.message
                : 'Unknown reservation expiry error',
          }),
        );
      },
    });
    this.schedulerRegistry.addCronJob(JOB_NAME, job);
    job.start();
    this.logger.log(
      JSON.stringify({
        event: 'reservation_expiry.scheduler_started',
        job: JOB_NAME,
        cronExpression,
        batchSize: this.batchSize(),
        maxSelectedPerRun: this.maxSelectedPerRun(),
      }),
    );
  }

  onModuleDestroy(): void {
    if (this.schedulerRegistry.doesExist('cron', JOB_NAME)) {
      this.schedulerRegistry.deleteCronJob(JOB_NAME);
    }
  }

  async processExpiredReservations(): Promise<ReservationExpiryRunMetric> {
    const startedAt = Date.now();
    const batchSize = this.batchSize();
    const maxSelectedPerRun = this.maxSelectedPerRun();
    const queryRunner = this.dataSource.createQueryRunner();
    let lockAcquired = false;

    try {
      await queryRunner.connect();
      lockAcquired = await this.tryAcquireWorkerLock(queryRunner);
      if (!lockAcquired) {
        return this.logMetric({
          metric: 'reservation_expiry.released_per_run',
          selectedCount: 0,
          releasedCount: 0,
          blockedByPaymentCount: 0,
          failedCount: 0,
          oldestPendingReservation: null,
          batchSize,
          maxSelectedPerRun,
          maxSelectedReached: false,
          durationMs: Date.now() - startedAt,
          skippedConcurrentRun: true,
        });
      }

      const detailed = this.lifecycle.processExpiredReservationBatch?.bind(this.lifecycle);
      const result = detailed
        ? await detailed(new Date(), batchSize, maxSelectedPerRun)
        : {
            selectedCount: 0,
            releasedCount: await this.lifecycle.releaseExpiredReservations(new Date(), batchSize),
            blockedByPaymentCount: 0,
            failedCount: 0,
            oldestPendingReservation: null,
            maxSelectedReached: false,
          };
      return this.logMetric({
        metric: 'reservation_expiry.released_per_run',
        ...result,
        batchSize,
        maxSelectedPerRun,
        durationMs: Date.now() - startedAt,
        skippedConcurrentRun: false,
      });
    } finally {
      if (lockAcquired) {
        await this.releaseWorkerLock(queryRunner);
      }
      await queryRunner.release();
    }
  }

  private async tryAcquireWorkerLock(
    queryRunner: QueryRunner,
  ): Promise<boolean> {
    const rows = (await queryRunner.query(
      'SELECT pg_try_advisory_lock($1, $2) AS acquired',
      [ADVISORY_LOCK_NAMESPACE, ADVISORY_LOCK_RESOURCE],
    )) as Array<{ acquired?: boolean | 't' | 1 }>;
    const acquired = rows[0]?.acquired;
    return acquired === true || acquired === 't' || acquired === 1;
  }

  private async releaseWorkerLock(queryRunner: QueryRunner): Promise<void> {
    try {
      await queryRunner.query('SELECT pg_advisory_unlock($1, $2)', [
        ADVISORY_LOCK_NAMESPACE,
        ADVISORY_LOCK_RESOURCE,
      ]);
    } catch (error: unknown) {
      this.logger.error(
        JSON.stringify({
          event: 'reservation_expiry.lock_release_failed',
          error:
            error instanceof Error
              ? error.message
              : 'Unknown advisory lock release error',
        }),
      );
    }
  }

  private batchSize(): number {
    const configured =
      this.config.get<string>('RESERVATION_EXPIRY_BATCH_SIZE')?.trim() ??
      String(DEFAULT_BATCH_SIZE);
    if (!/^\d+$/.test(configured)) {
      throw new Error(
        'RESERVATION_EXPIRY_BATCH_SIZE must be an integer between 1 and 1000.',
      );
    }
    const value = Number(configured);
    if (value < 1 || value > MAX_BATCH_SIZE) {
      throw new Error(
        'RESERVATION_EXPIRY_BATCH_SIZE must be an integer between 1 and 1000.',
      );
    }
    return value;
  }

  private isEnabled(): boolean {
    const value = this.config
      .get<string>('RESERVATION_EXPIRY_ENABLED')
      ?.trim()
      .toLowerCase();
    return value !== 'false' && value !== '0' && value !== 'off';
  }

  private maxSelectedPerRun(): number {
    const configured = this.config
      .get<string>('RESERVATION_EXPIRY_MAX_SELECTED_PER_RUN')
      ?.trim() ?? String(DEFAULT_MAX_SELECTED_PER_RUN);
    if (!/^\d+$/.test(configured)) {
      throw new Error('RESERVATION_EXPIRY_MAX_SELECTED_PER_RUN must be an integer between the batch size and 10000.');
    }
    const value = Number(configured);
    if (value < this.batchSize() || value > MAX_SELECTED_PER_RUN) {
      throw new Error('RESERVATION_EXPIRY_MAX_SELECTED_PER_RUN must be an integer between the batch size and 10000.');
    }
    return value;
  }

  private logMetric(
    metric: ReservationExpiryRunMetric,
  ): ReservationExpiryRunMetric {
    this.logger.log(
      JSON.stringify({
        event: 'reservation_expiry.run_completed',
        ...metric,
      }),
    );
    return metric;
  }
}
