import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Repository } from 'typeorm';
import { AuditLog } from '../entities/entities';
import { sanitizeLog } from '../common/logging/safe-log';
import type { RequestTrace } from '../common/logging/request-context';

export interface AuditEvent {
  action: string;
  entityType: 'checkout' | 'order' | 'inventory' | 'coupon' | 'payment' | 'return' | 'journal';
  entityId?: string | null;
  actorUserId?: string | null;
  trace?: Partial<RequestTrace>;
  details?: Record<string, unknown>;
}

@Injectable()
export class AuditService {
  constructor(@InjectRepository(AuditLog) private readonly repository: Repository<AuditLog>) {}

  async record(event: AuditEvent, manager?: EntityManager): Promise<void> {
    const target = manager?.getRepository(AuditLog) ?? this.repository;
    const trace = event.trace ?? {};
    await target.save(target.create({
      actorUserId: event.actorUserId ?? trace.userId ?? null,
      action: event.action,
      entityType: event.entityType,
      entityId: event.entityId ?? trace.orderId ?? trace.paymentTransactionId ?? null,
      details: sanitizeLog({
        requestId: trace.requestId,
        userId: trace.userId,
        orderId: trace.orderId,
        orderNumber: trace.orderNumber,
        paymentTransactionId: trace.paymentTransactionId,
        provider: trace.provider,
        attemptNumber: trace.attemptNumber,
        status: trace.status,
        duration: trace.duration,
        errorCode: trace.errorCode,
        ...event.details,
      }),
    }));
  }
}
