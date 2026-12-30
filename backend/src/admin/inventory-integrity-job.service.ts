import { Injectable, NotFoundException, OnApplicationBootstrap } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { InventoryIntegrityJob } from '../entities/entities';
import { InventoryLedgerIntegrityService } from '../orders/inventory-ledger-integrity.service';

@Injectable()
export class InventoryIntegrityJobService implements OnApplicationBootstrap {
  private running = false;

  constructor(
    @InjectRepository(InventoryIntegrityJob)
    private readonly jobs: Repository<InventoryIntegrityJob>,
    private readonly dataSource: DataSource,
    private readonly integrity: InventoryLedgerIntegrityService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.jobs.createQueryBuilder().update()
      .set({ status: 'queued', startedAt: null })
      .where("status = 'running' AND updated_at < now() - interval '5 minutes'")
      .execute();
    this.defer();
  }

  async create(requestedBy: string, requestId: string): Promise<InventoryIntegrityJob> {
    const job = await this.jobs.save(this.jobs.create({
      status: 'queued', requestedBy, requestId, report: null,
      errorCode: null, errorMessage: null, startedAt: null, completedAt: null,
    }));
    this.defer();
    return job;
  }

  async get(jobId: string): Promise<InventoryIntegrityJob> {
    const job = await this.jobs.findOneBy({ id: jobId });
    if (!job) throw new NotFoundException({ code: 'INVENTORY_INTEGRITY_JOB_NOT_FOUND', error: 'Job پیدا نشد.' });
    return job;
  }

  private defer(): void {
    setImmediate(() => { void this.drain(); });
  }

  private async drain(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      for (;;) {
        const id = await this.claimOne();
        if (!id) break;
        await this.execute(id);
      }
    } finally {
      this.running = false;
    }
  }

  private async claimOne(): Promise<string | null> {
    return this.dataSource.transaction(async (manager) => {
      const rows = await manager.query(`
        WITH candidate AS (
          SELECT id FROM inventory_integrity_jobs
          WHERE status='queued'
          ORDER BY created_at, id
          FOR UPDATE SKIP LOCKED
          LIMIT 1
        )
        UPDATE inventory_integrity_jobs job
        SET status='running', started_at=now(), updated_at=now()
        FROM candidate WHERE job.id=candidate.id
        RETURNING job.id
      `) as Array<{ id: string }>;
      return rows[0]?.id ?? null;
    });
  }

  private async execute(jobId: string): Promise<void> {
    const job = await this.jobs.findOneBy({ id: jobId });
    if (!job || job.status !== 'running') return;
    try {
      job.report = await this.integrity.inspect(
        job.requestedBy,
        job.requestId ?? `integrity-job:${job.id}`,
      );
      job.status = 'completed';
    } catch (error: unknown) {
      job.status = 'failed';
      job.errorCode = 'INVENTORY_LEDGER_INCONSISTENT';
      job.errorMessage = error instanceof Error ? error.message : 'Inspection failed';
    }
    job.completedAt = new Date();
    await this.jobs.save(job);
  }
}
