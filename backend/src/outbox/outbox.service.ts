import { Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { OutboxEvent } from '../entities/entities';

export interface DomainEventInput {
  dedupeKey: string;
  eventType: string;
  aggregateType: string;
  aggregateId: string;
  payload: Record<string, unknown>;
}

@Injectable()
export class OutboxService {
  async enqueue(
    manager: EntityManager,
    events: ReadonlyArray<DomainEventInput>,
    now = new Date(),
  ): Promise<void> {
    if (events.length === 0) return;
    await manager
      .createQueryBuilder()
      .insert()
      .into(OutboxEvent)
      .values(events.map((event) => ({
        ...event,
        status: 'pending' as const,
        publishAttemptCount: 0,
        nextAttemptAt: now,
        publishedAt: null,
        lastError: null,
      })))
      .orIgnore()
      .execute();
  }
}
