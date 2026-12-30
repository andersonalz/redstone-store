import { ConflictException, Inject, Injectable, Optional } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { AuditService } from '../audit/audit.service';
import { PaymentAttemptStatus } from '../common/enums/payment-attempt-status.enum';
import { PaymentIntentStatus } from '../common/enums/payment-intent-status.enum';
import { OrderPaymentStatus } from '../common/enums/payment-status.enum';
import { Order, PaymentIntent, PaymentTransaction } from '../entities/entities';
import { OutboxService } from '../outbox/outbox.service';
import { OrderLifecycleService } from '../orders/order-lifecycle.service';
import { FinancialReviewService } from './financial-review.service';
import { PaymentIntentService } from './payment-intent.service';
import { paymentRetryAt } from './payment-retry';
import { paymentOperationKey } from './payment-operation-key';
import { SEP_CONFIG, SepConfig } from './providers/sep/sep.config';
import { SepClient } from './providers/sep/sep.client';
import { SepClientError, SepReverseResponse } from './providers/sep/sep.types';
import { ZarinpalClient, ZarinpalClientError } from './providers/zarinpal/zarinpal.client';

const MAX_REVERSE_ATTEMPTS = 5;

@Injectable()
export class PaymentReverseService {
  constructor(
    private readonly dataSource: DataSource,
    @Inject(SEP_CONFIG) private readonly config: SepConfig,
    private readonly sep: SepClient,
    private readonly intents: PaymentIntentService,
    private readonly reviews: FinancialReviewService,
    private readonly outbox: OutboxService,
    private readonly audit: AuditService,
    private readonly lifecycle: OrderLifecycleService,
    @Optional() private readonly zarinpal?: ZarinpalClient,
  ) {}

  async request(attemptId: string, reason: string): Promise<void> {
    await this.dataSource.transaction(async (manager) => {
      const attempt = await manager.getRepository(PaymentTransaction).findOne({ where: { id: attemptId }, lock: { mode: 'pessimistic_write' } });
      if (!attempt) return;
      const intent = await this.intents.lock(manager, attempt.intentId);
      const order = await manager.getRepository(Order).findOne({ where: { id: attempt.orderId }, lock: { mode: 'pessimistic_write' } });
      if (!order) return;
      if (attempt.status === PaymentAttemptStatus.REVERSED) return;
      if (intent.succeededAttemptId === attempt.id && intent.status === PaymentIntentStatus.SUCCEEDED) {
        throw new ConflictException({ code: attempt.provider === 'zarinpal' ? 'ZARINPAL_REFUND_REQUIRED' : 'REFUND_REQUIRED', error: 'پرداخت قطعی سفارش باید از فرایند بازپرداخت مدیریت شود؛ Reverse برای پرداخت اضافه یا سفارش نهایی‌نشده است.' });
      }
      // Do not let a manual/admin request overwrite an in-flight provider-call
      // lease. The current worker owns that lease until nextRetryAt.
      if (
        [PaymentAttemptStatus.REVERSE_PENDING, PaymentAttemptStatus.REVERSE_RETRY_PENDING].includes(attempt.status) &&
        attempt.nextRetryAt !== null &&
        attempt.nextRetryAt > new Date()
      ) return;
      if (!attempt.referenceNumber) {
        await this.reviews.createInTransaction(manager, attempt, intent, order, 'REVERSE_REFERENCE_MISSING', { reason });
        return;
      }
      attempt.status = PaymentAttemptStatus.REVERSE_PENDING;
      attempt.nextRetryAt = new Date();
      attempt.lastErrorCode = reason;
      attempt.lastErrorMessage = 'پرداخت بانکی باید Reverse شود.';
      await manager.getRepository(PaymentTransaction).save(attempt);
      if (intent.status !== PaymentIntentStatus.SUCCEEDED) {
        intent.status = PaymentIntentStatus.REVERSE_PENDING;
        await manager.getRepository(PaymentIntent).save(intent);
      }
      if (order.paymentStatus !== OrderPaymentStatus.PAID) {
        order.paymentStatus = OrderPaymentStatus.REVERSE_PENDING;
        await manager.getRepository(Order).save(order);
      }
    });
  }

  async process(
    attemptId: string,
    now = new Date(),
    claimOwned = false,
  ): Promise<'reversed'|'retry'|'manual_review'|'noop'> {
    const work = await this.dataSource.transaction(async (manager) => {
      const attempt = await manager.getRepository(PaymentTransaction).findOne({ where: { id: attemptId }, lock: { mode: 'pessimistic_write' } });
      if (!attempt || attempt.status === PaymentAttemptStatus.REVERSED) return null;
      if (![PaymentAttemptStatus.REVERSE_PENDING, PaymentAttemptStatus.REVERSE_RETRY_PENDING].includes(attempt.status)) return null;
      // Scheduled reconciliation passes claimOwned=true because it has just
      // claimed this row with SKIP LOCKED. All direct/admin callers must honor
      // an existing lease so only one external Reverse request is in flight.
      if (!claimOwned && attempt.nextRetryAt !== null && attempt.nextRetryAt > now) return null;
      const intent = await this.intents.lock(manager, attempt.intentId);
      const order = await manager.getRepository(Order).findOne({ where: { id: attempt.orderId }, lock: { mode: 'pessimistic_write' } });
      if (!order || !attempt.referenceNumber ||
          (attempt.provider === 'sep' && this.config.terminalNumber === null) ||
          (attempt.provider === 'zarinpal' && (!attempt.gatewayToken || !this.zarinpal))) {
        if (order) await this.reviews.createInTransaction(manager, attempt, intent, order, 'REVERSE_PREREQUISITE_MISSING');
        return null;
      }
      attempt.status = PaymentAttemptStatus.REVERSE_PENDING;
      attempt.reverseAttemptCount += 1;
      attempt.reverseOperationKey = paymentOperationKey(
        attempt.provider, attempt.id,
        'reverse',
        attempt.reverseAttemptCount,
      );
      // Lease the Reverse while the provider call is in flight. A process
      // crash makes it claimable again after five minutes.
      attempt.nextRetryAt = new Date(now.getTime() + 5 * 60_000);
      await manager.getRepository(PaymentTransaction).save(attempt);
      return { attemptId: attempt.id, referenceNumber: attempt.referenceNumber, terminalNumber: this.config.terminalNumber, provider: attempt.provider, authority: attempt.gatewayToken };
    });
    if (!work) return 'noop';

    try {
      if (work.provider === 'zarinpal' && this.zarinpal && work.authority) {
        // Recover a Reverse whose successful response was lost before retrying.
        const inquiry = await this.zarinpal.inquiry(work.authority);
        if (inquiry.data.status !== 'REVERSED') {
          const response = await this.zarinpal.reverse(work.authority);
          await this.storeResponse(attemptId, response);
        } else {
          await this.storeResponse(attemptId, inquiry);
        }
        await this.markReversed(attemptId, { ResultCode: 100 }, now);
        return 'reversed';
      }
      if (work.provider !== 'sep' || work.terminalNumber === null) {
        return this.createManualReview(attemptId, 'REVERSE_PROVIDER_UNAVAILABLE', 'درگاه این تلاش پرداخت در دسترس نیست.', null);
      }
      const response = await this.sep.reverseTransaction({ RefNum: work.referenceNumber, TerminalNumber: work.terminalNumber });
      await this.storeResponse(attemptId, response);
      if (!isSuccessfulReverse(response, work.referenceNumber, work.terminalNumber)) {
        const code = `SEP_REVERSE_${String(response.ResultCode)}`;
        const message = response.ResultDescription || 'SEP Reverse rejected.';
        if (isPermanentReverseFailure(response)) {
          return this.createManualReview(attemptId, code, message, response);
        }
        return this.scheduleOrReview(attemptId, code, message, response, now);
      }
      await this.markReversed(attemptId, response, now);
      return 'reversed';
    } catch (error: unknown) {
      if (error instanceof ZarinpalClientError) {
        if (!error.transient) return this.createManualReview(attemptId, error.code, error.message, error.providerResponse);
        return this.scheduleOrReview(attemptId, error.code, error.message, error.providerResponse, now);
      }
      const normalized = error instanceof SepClientError
        ? error
        : new SepClientError('SEP_REVERSE_NETWORK_ERROR', 'ارتباط Reverse با SEP انجام نشد.');
      return this.scheduleOrReview(attemptId, normalized.code, normalized.message, normalized.providerResponse, now);
    }
  }

  private async storeResponse(attemptId: string, response: unknown): Promise<void> {
    await this.dataSource.transaction(async (manager) => {
      const attempt = await manager.getRepository(PaymentTransaction).findOne({ where: { id: attemptId }, lock: { mode: 'pessimistic_write' } });
      if (!attempt) return;
      const current = attempt.gatewayResponse && typeof attempt.gatewayResponse === 'object' && !Array.isArray(attempt.gatewayResponse)
        ? attempt.gatewayResponse as Record<string, unknown> : {};
      attempt.gatewayResponse = { ...current, reverse: response };
      await manager.getRepository(PaymentTransaction).save(attempt);
    });
  }

  private async createManualReview(
    attemptId: string,
    code: string,
    message: string,
    response: unknown,
  ): Promise<'manual_review'> {
    await this.dataSource.transaction(async (manager) => {
      const attempt = await manager.getRepository(PaymentTransaction).findOne({
        where: { id: attemptId }, lock: { mode: 'pessimistic_write' },
      });
      if (!attempt) return;
      const intent = await this.intents.lock(manager, attempt.intentId);
      const order = await manager.getRepository(Order).findOne({
        where: { id: attempt.orderId }, lock: { mode: 'pessimistic_write' },
      });
      if (!order) return;
      await this.reviews.createInTransaction(manager, attempt, intent, order,
        'REVERSE_BUSINESS_FAILURE', { code, message, response });
    });
    return 'manual_review';
  }

  private async scheduleOrReview(
    attemptId: string,
    code: string,
    message: string,
    response: unknown,
    now: Date,
  ): Promise<'retry'|'manual_review'> {
    return this.dataSource.transaction(async (manager) => {
      const attempt = await manager.getRepository(PaymentTransaction).findOne({ where: { id: attemptId }, lock: { mode: 'pessimistic_write' } });
      if (!attempt) return 'manual_review';
      const intent = await this.intents.lock(manager, attempt.intentId);
      const order = await manager.getRepository(Order).findOne({ where: { id: attempt.orderId }, lock: { mode: 'pessimistic_write' } });
      if (!order) return 'manual_review';
      attempt.lastErrorCode = code;
      attempt.lastErrorMessage = message;
      attempt.errorCode = code;
      attempt.errorMessage = message;
      const current = attempt.gatewayResponse && typeof attempt.gatewayResponse === 'object' && !Array.isArray(attempt.gatewayResponse)
        ? attempt.gatewayResponse as Record<string, unknown> : {};
      attempt.gatewayResponse = { ...current, reverseError: response };
      if (attempt.reverseAttemptCount >= MAX_REVERSE_ATTEMPTS) {
        await this.reviews.createInTransaction(manager, attempt, intent, order, 'REVERSE_RETRY_EXHAUSTED', { code, message });
        return 'manual_review';
      }
      attempt.status = PaymentAttemptStatus.REVERSE_RETRY_PENDING;
      attempt.nextRetryAt = paymentRetryAt(attempt.reverseAttemptCount, now);
      await manager.getRepository(PaymentTransaction).save(attempt);
      return 'retry';
    });
  }

  async markReversed(attemptId: string, response: Pick<SepReverseResponse, 'ResultCode'>, now: Date): Promise<void> {
    await this.dataSource.transaction(async (manager) => {
      const repository = manager.getRepository(PaymentTransaction);
      const observed = await repository.findOne({ where: { id: attemptId } });
      if (!observed) return;
      // Lock every Attempt before Intent and Order. This keeps the same global
      // lock order as finalization/expiry and lets reverse settlement decide
      // whether another bank identity is still unresolved.
      const attempts = await repository.find({
        where: { orderId: observed.orderId },
        order: { attemptNumber: 'ASC' },
        lock: { mode: 'pessimistic_write' },
      });
      const attempt = attempts.find((candidate) => candidate.id === attemptId);
      if (!attempt || attempt.status === PaymentAttemptStatus.REVERSED) return;
      const intent = await this.intents.lock(manager, attempt.intentId);
      const order = await manager.getRepository(Order).findOne({ where: { id: attempt.orderId }, lock: { mode: 'pessimistic_write' } });
      if (!order) return;
      attempt.status = PaymentAttemptStatus.REVERSED;
      attempt.finalizedAt = now;
      attempt.nextRetryAt = null;
      attempt.lastErrorCode = null;
      attempt.lastErrorMessage = null;
      await repository.save(attempt);
      if (intent.status !== PaymentIntentStatus.SUCCEEDED) {
        intent.status = PaymentIntentStatus.REVERSED;
        intent.reversedAt = now;
        intent.lastErrorCode = null;
        intent.lastErrorMessage = null;
        await manager.getRepository(PaymentIntent).save(intent);
      }
      if (intent.status === PaymentIntentStatus.SUCCEEDED) {
        // This is an additional charge for an Order that already has a winning
        // Attempt. Reversing the extra charge must not downgrade the Order's
        // paid projection.
        if (order.paymentStatus !== OrderPaymentStatus.PAID) {
          order.paymentStatus = OrderPaymentStatus.PAID;
          await manager.getRepository(Order).save(order);
        }
      } else if (order.paymentStatus !== OrderPaymentStatus.PAID) {
        order.paymentStatus = OrderPaymentStatus.REVERSED;
        await manager.getRepository(Order).save(order);
      }
      await this.lifecycle.settleAfterSuccessfulReverse(manager, order, intent, attempts, now);
      await this.outbox.enqueue(manager, [{
        dedupeKey: `payment.reversed:${attempt.id}`,
        eventType: 'payment.reversed',
        aggregateType: 'payment',
        aggregateId: attempt.id,
        payload: { paymentAttemptId: attempt.id, paymentIntentId: intent.id, orderId: order.id, referenceNumber: attempt.referenceNumber, providerResultCode: response.ResultCode },
      }], now);
      await this.audit.record({
        action: 'payment.reversed', entityType: 'payment', entityId: attempt.id,
        actorUserId: order.userId,
        trace: { requestId: 'payment-reverse', orderId: order.id, orderNumber: order.orderNumber, paymentTransactionId: attempt.id, provider: attempt.provider, attemptNumber: attempt.attemptNumber, status: attempt.status },
      }, manager);
    });
  }

}

export function isSuccessfulReverse(
  response: SepReverseResponse,
  referenceNumber: string,
  terminalNumber?: number,
): boolean {
  const returnedReferences = [
    response.TransactionDetail?.RefNum?.trim(),
    response.ReferenceNumber?.trim(),
  ].filter((value): value is string => Boolean(value));
  const returnedTerminal = response.TransactionDetail?.TerminalNumber;
  return response.ResultCode === 0 &&
    response.Success === true &&
    returnedReferences.length > 0 &&
    returnedReferences.every((value) => value === referenceNumber) &&
    (terminalNumber === undefined || returnedTerminal === undefined || returnedTerminal === terminalNumber);
}

export function isPermanentReverseFailure(response: SepReverseResponse): boolean {
  // Configuration/reference validation failures are deterministic. Other
  // business rejections are retried because SEP may return a temporary host or
  // settlement state as a business-level code even when HTTP succeeds.
  return [-104, -105, -106].includes(response.ResultCode);
}
