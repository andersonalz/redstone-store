import { createHash } from 'node:crypto';
import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EntityManager, IsNull, MoreThan } from 'typeorm';
import { CheckoutQuoteRecord } from '../entities/entities';
import type { CheckoutQuoteDto } from './dto/checkout.dto';
import { CHECKOUT_CANONICAL_VERSION } from './checkout-canonical';

export interface CheckoutQuoteIdentity {
  userId?: string | null;
  sessionIdentifier?: string | null;
  ip?: string | null;
}

@Injectable()
export class CheckoutQuoteService {
  constructor(private readonly config: ConfigService) {}

  ttlSeconds(): number { return this.integer('CHECKOUT_QUOTE_TTL_SECONDS', 900, 60, 3600); }
  retentionDays(): number { return this.integer('CHECKOUT_QUOTE_RETENTION_DAYS', 7, 1, 90); }
  cleanupBatchSize(): number { return this.integer('CHECKOUT_QUOTE_CLEANUP_BATCH_SIZE', 1000, 1, 10_000); }
  cleanupEnabled(): boolean { return this.config.get<string>('CHECKOUT_QUOTE_CLEANUP_ENABLED')?.trim().toLowerCase() !== 'false'; }
  reuseEnabled(): boolean { return this.config.get<string>('CHECKOUT_QUOTE_REUSE_ENABLED')?.trim().toLowerCase() !== 'false'; }

  async findReusable(
    manager: EntityManager,
    requestHash: string,
    identity: CheckoutQuoteIdentity,
    now: Date,
  ): Promise<CheckoutQuoteDto | null> {
    if (!this.reuseEnabled()) return null;
    const normalized = this.normalizeIdentity(identity);
    const record = await manager.getRepository(CheckoutQuoteRecord).findOne({
      where: {
        requestHash,
        canonicalVersion: CHECKOUT_CANONICAL_VERSION,
        userId: normalized.userId ?? IsNull(),
        sessionIdentifier: normalized.sessionIdentifier ?? IsNull(),
        expiresAt: MoreThan(now),
      },
      order: { createdAt: 'DESC' },
    });
    if (!record) return null;
    const snapshot = record.responseSnapshot as CheckoutQuoteDto;
    return {
      ...snapshot,
      canonicalVersion: record.canonicalVersion,
    };
  }

  async persist(
    manager: EntityManager,
    value: {
      quote: CheckoutQuoteDto;
      requestHash: string;
      requestSnapshot: unknown;
    },
    identity: CheckoutQuoteIdentity,
    now: Date,
  ): Promise<void> {
    const normalized = this.normalizeIdentity(identity);
    const repository = manager.getRepository(CheckoutQuoteRecord);
    const active = await repository.count({
      where: {
        userId: normalized.userId ?? IsNull(),
        sessionIdentifier: normalized.sessionIdentifier ?? IsNull(),
        expiresAt: MoreThan(now),
      },
    });
    const maximum = this.integer('CHECKOUT_QUOTE_MAX_ACTIVE', 20, 1, 100);
    if (active >= maximum) {
      throw new HttpException({
        code: 'CHECKOUT_QUOTE_RATE_LIMITED',
        error: 'تعداد Quoteهای فعال بیش از حد مجاز است.',
      }, HttpStatus.TOO_MANY_REQUESTS);
    }
    await repository.save(repository.create({
      id: value.quote.quoteId,
      canonicalVersion: CHECKOUT_CANONICAL_VERSION,
      quoteHash: value.quote.quoteHash,
      requestHash: value.requestHash,
      userId: normalized.userId,
      sessionIdentifier: normalized.sessionIdentifier,
      requestSnapshot: value.requestSnapshot,
      responseSnapshot: value.quote,
      expiresAt: new Date(value.quote.expiresAt),
    }));
  }

  async cleanup(manager: EntityManager, now = new Date()): Promise<number> {
    if (!this.cleanupEnabled()) return 0;
    const cutoff = new Date(now.getTime() - this.retentionDays() * 86_400_000);
    const rows = await manager.query(
      `SELECT quote.id
       FROM checkout_quotes quote
       WHERE quote.expires_at < $1
         AND quote.created_at < $2
         AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.accepted_quote_id = quote.id)
       ORDER BY quote.created_at ASC, quote.id ASC
       FOR UPDATE SKIP LOCKED
       LIMIT $3`,
      [now, cutoff, this.cleanupBatchSize()],
    ) as Array<{ id: string }>;
    if (rows.length === 0) return 0;
    await manager.getRepository(CheckoutQuoteRecord).delete(rows.map((row) => row.id));
    return rows.length;
  }

  private normalizeIdentity(identity: CheckoutQuoteIdentity): { userId: string | null; sessionIdentifier: string | null } {
    const session = identity.sessionIdentifier?.trim().slice(0, 128);
    const ip = identity.ip?.trim();
    return {
      userId: identity.userId ?? null,
      sessionIdentifier: session || (ip ? `ip:${createHash('sha256').update(ip).digest('hex')}` : null),
    };
  }

  private integer(name: string, fallback: number, min: number, max: number): number {
    const value = Number(this.config.get<string>(name));
    return Number.isSafeInteger(value) && value >= min && value <= max ? value : fallback;
  }
}
