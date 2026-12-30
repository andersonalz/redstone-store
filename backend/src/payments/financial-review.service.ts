import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { AuditService } from '../audit/audit.service';
import { PaymentAttemptStatus } from '../common/enums/payment-attempt-status.enum';
import { PaymentIntentStatus } from '../common/enums/payment-intent-status.enum';
import { OrderPaymentStatus } from '../common/enums/payment-status.enum';
import {
  FinancialReview,
  Order,
  PaymentIntent,
  PaymentTransaction,
} from '../entities/entities';
import { OutboxService } from '../outbox/outbox.service';

export type FinancialReviewResolution = 'paid' | 'reversed' | 'no_charge_confirmed';

@Injectable()
export class FinancialReviewService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
  ) {}

  async create(
    attemptId: string,
    reason: string,
    details: Record<string, unknown> = {},
  ): Promise<FinancialReview | null> {
    return this.dataSource.transaction(async (manager) => {
      const attempt = await manager.getRepository(PaymentTransaction).findOne({
        where: { id: attemptId }, lock: { mode: 'pessimistic_write' },
      });
      if (!attempt) return null;
      const intent = await manager.getRepository(PaymentIntent).findOne({
        where: { id: attempt.intentId }, lock: { mode: 'pessimistic_write' },
      });
      const order = await manager.getRepository(Order).findOne({
        where: { id: attempt.orderId }, lock: { mode: 'pessimistic_write' },
      });
      if (!intent || !order) return null;
      return this.createInTransaction(manager, attempt, intent, order, reason, details);
    });
  }

  async createInTransaction(
    manager: EntityManager,
    attempt: PaymentTransaction,
    intent: PaymentIntent,
    order: Order,
    reason: string,
    details: Record<string, unknown> = {},
    now = new Date(),
  ): Promise<FinancialReview> {
    const repository = manager.getRepository(FinancialReview);
    const existing = await repository.createQueryBuilder('review')
      .where('review.paymentTransactionId = :attemptId', { attemptId: attempt.id })
      .andWhere('review.status = :status', { status: 'open' })
      .setLock('pessimistic_write')
      .getOne();
    if (existing) return existing;

    attempt.status = PaymentAttemptStatus.MANUAL_REVIEW;
    attempt.nextRetryAt = null;
    attempt.lastErrorCode = reason;
    attempt.lastErrorMessage = 'پرداخت برای بررسی مالی دستی متوقف شد.';
    attempt.errorCode = attempt.lastErrorCode;
    attempt.errorMessage = attempt.lastErrorMessage;
    await manager.getRepository(PaymentTransaction).save(attempt);
    if (intent.status !== PaymentIntentStatus.SUCCEEDED) {
      intent.status = PaymentIntentStatus.FINANCIAL_REVIEW;
      intent.lastErrorCode = reason;
      intent.lastErrorMessage = attempt.lastErrorMessage;
      await manager.getRepository(PaymentIntent).save(intent);
    }
    if (order.paymentStatus !== OrderPaymentStatus.PAID) {
      order.paymentStatus = OrderPaymentStatus.FINANCIAL_REVIEW;
      await manager.getRepository(Order).save(order);
    }
    const review = await repository.save(repository.create({
      paymentTransactionId: attempt.id,
      paymentIntentId: intent.id,
      orderId: order.id,
      status: 'open',
      reason,
      details,
      resolution: null,
      resolutionNote: null,
      resolvedBy: null,
      resolvedAt: null,
    }));
    await this.outbox.enqueue(manager, [{
      dedupeKey: `payment.manual_review_created:${attempt.id}`,
      eventType: 'payment.manual_review_created',
      aggregateType: 'payment',
      aggregateId: attempt.id,
      payload: { paymentAttemptId: attempt.id, paymentIntentId: intent.id, orderId: order.id, reviewId: review.id, reason },
    }], now);
    await this.audit.record({
      action: 'payment.manual_review_created',
      entityType: 'payment',
      entityId: attempt.id,
      actorUserId: order.userId,
      trace: { requestId: 'payment-reconciliation', orderId: order.id, orderNumber: order.orderNumber, paymentTransactionId: attempt.id, provider: attempt.provider, attemptNumber: attempt.attemptNumber, status: attempt.status, errorCode: reason },
      details: { reviewId: review.id, ...details },
    }, manager);
    return review;
  }

  listOpen(): Promise<FinancialReview[]> {
    return this.dataSource.getRepository(FinancialReview).find({
      where: { status: 'open' },
      order: { createdAt: 'ASC', id: 'ASC' },
      take: 500,
    });
  }

  async resolve(
    reviewId: string,
    resolution: FinancialReviewResolution,
    note: string,
    actorUserId: string,
    now = new Date(),
  ): Promise<FinancialReview> {
    return this.dataSource.transaction(async (manager) => {
      const review = await manager.getRepository(FinancialReview).findOne({
        where: { id: reviewId }, lock: { mode: 'pessimistic_write' },
      });
      if (!review) throw new NotFoundException({ code: 'FINANCIAL_REVIEW_NOT_FOUND', error: 'بررسی مالی پیدا نشد.' });
      if (review.status === 'resolved') return review;
      const attempt = await manager.getRepository(PaymentTransaction).findOne({
        where: { id: review.paymentTransactionId }, lock: { mode: 'pessimistic_write' },
      });
      const intent = await manager.getRepository(PaymentIntent).findOne({
        where: { id: review.paymentIntentId }, lock: { mode: 'pessimistic_write' },
      });
      const order = await manager.getRepository(Order).findOne({
        where: { id: review.orderId }, lock: { mode: 'pessimistic_write' },
      });
      if (!attempt || !intent || !order) throw new NotFoundException({ code: 'FINANCIAL_REVIEW_TARGET_NOT_FOUND', error: 'رکورد مالی مرتبط پیدا نشد.' });
      if (resolution === 'paid' && (attempt.status !== PaymentAttemptStatus.SUCCEEDED || order.paymentStatus !== OrderPaymentStatus.PAID)) {
        throw new ConflictException({ code: 'FINANCIAL_REVIEW_NOT_PAID', error: 'ابتدا Reconcile موفق پرداخت را ثبت کنید.' });
      }
      if (resolution === 'reversed' && attempt.status !== PaymentAttemptStatus.REVERSED) {
        throw new ConflictException({ code: 'FINANCIAL_REVIEW_NOT_REVERSED', error: 'ابتدا Reverse موفق را ثبت کنید.' });
      }
      if (resolution === 'no_charge_confirmed') {
        if (attempt.status === PaymentAttemptStatus.MANUAL_REVIEW) {
          attempt.status = PaymentAttemptStatus.FAILED_CONFIRMED;
          attempt.lastErrorCode = 'NO_CHARGE_CONFIRMED';
          attempt.lastErrorMessage = note;
          attempt.errorCode = attempt.lastErrorCode;
          attempt.errorMessage = note;
          attempt.failedAt = now;
          await manager.getRepository(PaymentTransaction).save(attempt);
          if (intent.status !== PaymentIntentStatus.SUCCEEDED) {
            intent.status = PaymentIntentStatus.REQUIRES_PAYMENT;
            intent.lastErrorCode = attempt.lastErrorCode;
            intent.lastErrorMessage = note;
            await manager.getRepository(PaymentIntent).save(intent);
          }
          if (order.paymentStatus !== OrderPaymentStatus.PAID) {
            order.paymentStatus = OrderPaymentStatus.FAILED;
            await manager.getRepository(Order).save(order);
          }
        } else if (![
          PaymentAttemptStatus.FAILED_CONFIRMED,
          PaymentAttemptStatus.CANCELED_CONFIRMED,
          PaymentAttemptStatus.EXPIRED,
        ].includes(attempt.status)) {
          throw new ConflictException({ code: 'FINANCIAL_REVIEW_CHARGE_UNRESOLVED', error: 'عدم برداشت وجه هنوز تأیید نشده است.' });
        }
      }
      review.status = 'resolved';
      review.resolution = resolution;
      review.resolutionNote = note;
      review.resolvedBy = actorUserId;
      review.resolvedAt = now;
      await manager.getRepository(FinancialReview).save(review);
      await this.audit.record({
        action: 'payment.manual_review_resolved',
        entityType: 'payment',
        entityId: attempt.id,
        actorUserId,
        trace: { requestId: 'admin-financial-review', orderId: order.id, orderNumber: order.orderNumber, paymentTransactionId: attempt.id, status: attempt.status },
        details: { reviewId, resolution, note },
      }, manager);
      return review;
    });
  }
}
