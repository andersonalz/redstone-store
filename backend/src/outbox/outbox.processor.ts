import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { DataSource } from 'typeorm';
import { OutboxEvent } from '../entities/entities';
import { OutboxPublisher } from './outbox.publisher';

const MAX_ATTEMPTS = 12;

@Injectable()
export class OutboxProcessor implements OnApplicationBootstrap {
  private readonly logger = new Logger(OutboxProcessor.name);
  private running = false;

  constructor(
    private readonly dataSource: DataSource,
    private readonly publisher: OutboxPublisher,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.recoverAbandoned();
  }

  @Interval('payment-outbox-dispatch', 5_000)
  async dispatch(): Promise<number> {
    if (process.env.OUTBOX_DISPATCH_ENABLED === 'false') return 0;
    if (this.running) return 0;
    this.running = true;
    try {
      await this.recoverAbandoned();
      const ids = await this.claim(50);
      for (const id of ids) await this.publish(id);
      return ids.length;
    } finally {
      this.running = false;
    }
  }

  private async recoverAbandoned(): Promise<void> {
    await this.dataSource.query(`
      UPDATE outbox_events
      SET status='retry', next_attempt_at=now(), updated_at=now(),
          last_error=COALESCE(last_error, 'Recovered abandoned outbox claim')
      WHERE status='processing' AND updated_at < now() - interval '5 minutes'
    `);
  }

  private async claim(limit: number): Promise<string[]> {
    return this.dataSource.transaction(async (manager) => {
      const rows = await manager.query(`
        WITH due AS (
          SELECT id FROM outbox_events
          WHERE status IN ('pending','retry') AND next_attempt_at <= now()
          ORDER BY next_attempt_at, created_at, id
          FOR UPDATE SKIP LOCKED
          LIMIT $1
        )
        UPDATE outbox_events event
        SET status='processing', publish_attempt_count=publish_attempt_count+1,
            updated_at=now()
        FROM due WHERE event.id=due.id
        RETURNING event.id
      `, [limit]) as Array<{ id: string }>;
      return rows.map((row) => row.id);
    });
  }

  private async publish(id: string): Promise<void> {
    const repository = this.dataSource.getRepository(OutboxEvent);
    const event = await repository.findOneBy({ id });
    if (!event || event.status !== 'processing') return;
    try {
      // Delivery is at-least-once. A crash after the external publisher accepts
      // the event and before this row is marked published replays the same
      // dedupeKey, allowing the consumer to reject duplicates safely.
      await this.publisher.publish(event);
      event.status = 'published';
      event.publishedAt = new Date();
      event.lastError = null;
      await repository.save(event);
    } catch (error: unknown) {
      event.status = 'retry';
      event.lastError = error instanceof Error ? error.message : 'Outbox publish failed';
      const exponent = Math.min(event.publishAttemptCount, 8);
      event.nextAttemptAt = new Date(Date.now() + 2 ** exponent * 1_000);
      if (event.publishAttemptCount >= MAX_ATTEMPTS) {
        this.logger.error(JSON.stringify({
          event: 'domain_event.retry_exhausted',
          eventId: event.id,
          dedupeKey: event.dedupeKey,
        }));
      }
      await repository.save(event);
    }
  }
}
