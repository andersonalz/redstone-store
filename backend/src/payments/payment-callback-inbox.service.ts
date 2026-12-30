import { createHash, randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { PaymentCallbackInboxStatus } from '../common/enums/payment-callback-inbox-status.enum';
import { Order, PaymentCallbackInbox, PaymentTransaction } from '../entities/entities';
import { normalizeSepCallback, normalizeZarinpalCallback, RawSepCallbackPayload } from './payment-callback';

export interface PersistedCallback {
  inbox: PaymentCallbackInbox;
  duplicate: boolean;
  orderNumber: string | null;
}

@Injectable()
export class PaymentCallbackInboxService {
  constructor(private readonly dataSource: DataSource) {}

  async ingest(
    payload: RawSepCallbackPayload,
    receivedAt = new Date(),
    provider: 'sep' | 'zarinpal' = 'sep',
  ): Promise<PersistedCallback> {
    const callback = provider === 'sep' ? normalizeSepCallback(payload) : normalizeZarinpalCallback(payload);
    const fingerprint = callbackFingerprint(payload, provider);
    const id = randomUUID();
    await this.dataSource.createQueryBuilder()
      .insert()
      .into(PaymentCallbackInbox)
      .values({
        id,
        provider,
        eventFingerprint: fingerprint,
        gatewayToken: callback.token || null,
        payload,
        receivedAt,
        status: PaymentCallbackInboxStatus.PENDING,
        attemptCount: 0,
        nextAttemptAt: receivedAt,
        processedAt: null,
        lastError: null,
      })
      .orIgnore()
      .execute();
    let inbox = await this.dataSource.getRepository(PaymentCallbackInbox).findOneByOrFail({
      provider, eventFingerprint: fingerprint,
    });
    const inserted = inbox.id === id;
    // A duplicate callback is also a recovery signal. Re-queue it unless a
    // worker currently owns the row; the attempt state machine is idempotent.
    if (!inserted && inbox.status !== PaymentCallbackInboxStatus.PROCESSING) {
      await this.dataSource.getRepository(PaymentCallbackInbox).update(inbox.id, {
        status: PaymentCallbackInboxStatus.PENDING,
        nextAttemptAt: receivedAt,
        processedAt: null,
      });
      inbox = await this.dataSource.getRepository(PaymentCallbackInbox).findOneByOrFail({
        id: inbox.id,
      });
    }
    const orderNumber = await this.resolveOrderNumber(callback.token, callback.orderNumber, provider);
    return { inbox, duplicate: !inserted, orderNumber };
  }

  async claimDueIds(limit = 50): Promise<string[]> {
    return this.dataSource.transaction(async (manager) => {
      const rows = await manager.getRepository(PaymentCallbackInbox)
        .createQueryBuilder('inbox')
        .where('inbox.status IN (:...statuses)', {
          statuses: [PaymentCallbackInboxStatus.PENDING, PaymentCallbackInboxStatus.RETRY],
        })
        .andWhere('inbox.nextAttemptAt <= :now', { now: new Date() })
        .orderBy('inbox.nextAttemptAt', 'ASC')
        .addOrderBy('inbox.receivedAt', 'ASC')
        .addOrderBy('inbox.id', 'ASC')
        .setLock('pessimistic_write')
        .setOnLocked('skip_locked')
        .take(Math.max(1, Math.min(500, Math.trunc(limit))))
        .getMany();
      for (const row of rows) {
        row.status = PaymentCallbackInboxStatus.PROCESSING;
        row.attemptCount += 1;
      }
      if (rows.length > 0) await manager.getRepository(PaymentCallbackInbox).save(rows);
      return rows.map((row) => row.id);
    });
  }

  get(id: string): Promise<PaymentCallbackInbox | null> {
    return this.dataSource.getRepository(PaymentCallbackInbox).findOneBy({ id });
  }

  async processed(id: string, now = new Date()): Promise<void> {
    await this.dataSource.getRepository(PaymentCallbackInbox).update(id, {
      status: PaymentCallbackInboxStatus.PROCESSED,
      processedAt: now,
      lastError: null,
    });
  }

  async retry(id: string, error: string, nextAttemptAt: Date): Promise<void> {
    await this.dataSource.getRepository(PaymentCallbackInbox).update(id, {
      status: PaymentCallbackInboxStatus.RETRY,
      lastError: error.slice(0, 4_000),
      nextAttemptAt,
    });
  }

  async failed(id: string, error: string): Promise<void> {
    await this.dataSource.getRepository(PaymentCallbackInbox).update(id, {
      status: PaymentCallbackInboxStatus.FAILED,
      lastError: error.slice(0, 4_000),
    });
  }

  async recoverAbandoned(): Promise<void> {
    await this.dataSource.query(`
      UPDATE payment_callback_inbox
      SET status='retry', next_attempt_at=now(), updated_at=now(),
          last_error=COALESCE(last_error, 'Recovered abandoned callback claim')
      WHERE status='processing' AND updated_at < now() - interval '5 minutes'
    `);
  }

  private async resolveOrderNumber(token: string, callbackOrderNumber: string, provider: string): Promise<string | null> {
    if (token) {
      const attempt = await this.dataSource.getRepository(PaymentTransaction).findOne({
        select: { orderId: true },
        where: { provider, gatewayToken: token },
      });
      if (attempt) {
        return (await this.dataSource.getRepository(Order).findOne({
          select: { orderNumber: true }, where: { id: attempt.orderId },
        }))?.orderNumber ?? null;
      }
    }
    if (!callbackOrderNumber) return null;
    return (await this.dataSource.getRepository(Order).findOne({
      select: { orderNumber: true }, where: { orderNumber: callbackOrderNumber },
    }))?.orderNumber ?? null;
  }
}

export function callbackFingerprint(payload: RawSepCallbackPayload, provider = 'sep'): string {
  const callback = provider === 'sep' ? normalizeSepCallback(payload) : normalizeZarinpalCallback(payload);
  return createHash('sha256').update(stableJson({
    provider,
    method: payload.method.toUpperCase(),
    callback,
    query: payload.query,
    body: payload.body,
  })).digest('hex');
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.entries(value as Record<string, unknown>)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, item]) => `${JSON.stringify(key)}:${stableJson(item)}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}
