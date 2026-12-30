import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';
import { CronJob } from 'cron';
import { DataSource } from 'typeorm';
import { CheckoutQuoteService } from './checkout-quote.service';

const JOB_NAME = 'checkout-quote-cleanup';

@Injectable()
export class CheckoutQuoteCleanupProcessor implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(CheckoutQuoteCleanupProcessor.name);
  constructor(
    private readonly dataSource: DataSource,
    private readonly quotes: CheckoutQuoteService,
    private readonly scheduler: SchedulerRegistry,
  ) {}
  onApplicationBootstrap(): void {
    if (!this.quotes.cleanupEnabled()) return;
    const job = CronJob.from({
      cronTime: process.env.CHECKOUT_QUOTE_CLEANUP_CRON?.trim() || '17 3 * * *',
      onTick: async () => { await this.run(); },
      start: false,
      waitForCompletion: true,
      name: JOB_NAME,
    });
    this.scheduler.addCronJob(JOB_NAME, job);
    job.start();
  }
  onModuleDestroy(): void {
    if (this.scheduler.doesExist('cron', JOB_NAME)) this.scheduler.deleteCronJob(JOB_NAME);
  }
  async run(): Promise<number> {
    const deleted = await this.dataSource.transaction((manager) => this.quotes.cleanup(manager));
    this.logger.log(JSON.stringify({ event: 'checkout_quote.cleanup_completed', deleted }));
    return deleted;
  }
}
