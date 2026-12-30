import { Injectable, NotFoundException, Optional } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { AuditService } from '../audit/audit.service';
import { InventoryReservationStatus } from '../common/enums/inventory-reservation-status.enum';
import { OrderStatus } from '../common/enums/order-status.enum';
import { PaymentAttemptStatus } from '../common/enums/payment-attempt-status.enum';
import { PaymentIntentStatus } from '../common/enums/payment-intent-status.enum';
import { OrderPaymentStatus } from '../common/enums/payment-status.enum';
import { Order, PaymentIntent, PaymentTransaction } from '../entities/entities';
import { OrderLifecycleService } from '../orders/order-lifecycle.service';
import { OutboxService } from '../outbox/outbox.service';
import { FinancialReviewService } from './financial-review.service';
import type { PaymentCallbackSnapshot } from './payment-attempt.service';
import { PaymentIntentService } from './payment-intent.service';
import type { SepVerifyResponse } from './providers/sep/sep.types';

export class PaymentVerificationError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly shouldReverse = false,
  ) {
    super(message);
    this.name = 'PaymentVerificationError';
  }
}

export interface FinalizationValidationInput {
  transaction: PaymentTransaction;
  order: Order;
  callback: PaymentCallbackSnapshot;
  verify: SepVerifyResponse;
  now: Date;
}

export function validateSepFinalization(input: FinalizationValidationInput): void {
  const { transaction, order, callback, verify, now } = input;
  const detail = verify.TransactionDetail;
  if (verify.Success !== true || verify.ResultCode !== 0 || !detail) {
    throw new PaymentVerificationError(
      `SEP_VERIFY_${String(verify.ResultCode)}`,
      verify.ResultDescription || 'SEP Verify was not successful.',
      false,
    );
  }
  if (!transaction.gatewayToken || transaction.gatewayToken !== callback.token) {
    throw new PaymentVerificationError('GATEWAY_TOKEN_MISMATCH', 'توکن Callback با تراکنش پرداخت تطبیق ندارد.', true);
  }
  if (!transaction.terminalId || callback.terminalId !== transaction.terminalId || String(detail.TerminalNumber) !== transaction.terminalId) {
    throw new PaymentVerificationError('TERMINAL_ID_MISMATCH', 'شماره ترمینال SEP با تراکنش تطبیق ندارد.', true);
  }
  if (
    callback.amountRial !== order.amountRial ||
    transaction.amountRial !== order.amountRial ||
    String(detail.OrginalAmount) !== order.amountRial ||
    String(detail.AffectiveAmount) !== order.amountRial
  ) {
    throw new PaymentVerificationError('AMOUNT_MISMATCH', 'مبلغ تأییدشده SEP با مبلغ سفارش تطبیق ندارد.', true);
  }
  if (!transaction.merchantOrderNumber || callback.orderNumber !== order.orderNumber || transaction.merchantOrderNumber !== order.orderNumber) {
    throw new PaymentVerificationError('ORDER_NUMBER_MISMATCH', 'شماره سفارش Callback با سفارش تطبیق ندارد.', true);
  }
  // Callback status/order is not authoritative. A failed or canceled browser
  // callback may be followed by a successful server-to-server Verify.
  if (!callback.referenceNumber || callback.referenceNumber !== detail.RefNum) {
    throw new PaymentVerificationError('REFERENCE_NUMBER_MISMATCH', 'رسید دیجیتال Callback و Verify تطبیق ندارد.', true);
  }
  if (callback.rrn && detail.RRN && callback.rrn !== detail.RRN) {
    throw new PaymentVerificationError('RRN_MISMATCH', 'شماره مرجع Callback و Verify تطبیق ندارد.', true);
  }
  if (!isOrderFinalizable(order, now)) {
    const reservationExpired =
      order.inventoryReservationStatus === InventoryReservationStatus.RESERVED &&
      order.reservationExpiresAt !== null &&
      order.reservationExpiresAt <= now;
    throw new PaymentVerificationError(
      reservationExpired ? 'RESERVATION_EXPIRED' : 'ORDER_NOT_FINALIZABLE',
      'سفارش یا Reservation دیگر قابل نهایی‌شدن نیست.',
      true,
    );
  }
}

export function isOrderFinalizable(order: Order, now: Date): boolean {
  if (order.inventoryReservationStatus !== InventoryReservationStatus.RESERVED) return false;
  if (order.status === OrderStatus.PAYMENT_RESOLUTION_REQUIRED) return true;
  if (![OrderStatus.PENDING_PAYMENT, OrderStatus.CANCELED, OrderStatus.EXPIRED].includes(order.status)) return false;
  return Boolean(order.reservationExpiresAt && order.reservationExpiresAt > now);
}

export interface PaymentFinalizationOutcome {
  order: Order;
  replayed: boolean;
  reverseRequired: boolean;
  manualReview: boolean;
  reason?: string;
}

/** Evidence from a provider's authenticated server-to-server verification. */
export interface VerifiedPaymentEvidence {
  provider: 'sep' | 'zarinpal';
  token: string;
  merchantId: string;
  amountRial: string;
  orderNumber: string;
  referenceNumber: string;
  rrn: string;
  traceNumber: string;
  responseCode: string;
}

@Injectable()
export class PaymentFinalizationService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly orderLifecycle: OrderLifecycleService,
    private readonly audit: AuditService,
    @Optional() private readonly intents?: PaymentIntentService,
    @Optional() private readonly outbox?: OutboxService,
    @Optional() private readonly reviews?: FinancialReviewService,
  ) {}

  async finalizeVerifiedPayment(
    transactionId: string,
    callback: PaymentCallbackSnapshot,
    verify: SepVerifyResponse,
    now = new Date(),
  ): Promise<PaymentFinalizationOutcome> {
    const detail = verify.TransactionDetail;
    if (verify.Success !== true || verify.ResultCode !== 0 || !detail) {
      throw new PaymentVerificationError(`SEP_VERIFY_${String(verify.ResultCode)}`, verify.ResultDescription || 'SEP Verify was not successful.');
    }
    return this.finalizeEvidence(transactionId, {
      provider: 'sep', token: callback.token, merchantId: String(detail.TerminalNumber),
      amountRial: String(detail.OrginalAmount), orderNumber: callback.orderNumber,
      referenceNumber: detail.RefNum, rrn: detail.RRN || callback.rrn,
      traceNumber: detail.StraceNo || callback.traceNumber, responseCode: callback.status,
    }, now, (transaction, order) => validateSepFinalization({ transaction, order, callback, verify, now }));
  }

  async finalizeEvidence(
    transactionId: string,
    evidence: VerifiedPaymentEvidence,
    now = new Date(),
    validateProvider?: (transaction: PaymentTransaction, order: Order) => void,
  ): Promise<PaymentFinalizationOutcome> {
    return this.dataSource.transaction(async (manager) => {
      const transactionRepository = manager.getRepository(PaymentTransaction);
      const transaction = await transactionRepository.findOne({
        where: { id: transactionId }, lock: { mode: 'pessimistic_write' },
      });
      if (!transaction) throw new NotFoundException({ code: 'PAYMENT_TRANSACTION_NOT_FOUND', error: 'تراکنش پرداخت پیدا نشد.' });
      const intent = this.intents
        ? await this.intents.lock(manager, transaction.intentId)
        : await manager.getRepository(PaymentIntent).findOne({ where: { id: transaction.intentId }, lock: { mode: 'pessimistic_write' } });
      if (!intent) throw new NotFoundException({ code: 'PAYMENT_INTENT_NOT_FOUND', error: 'Payment Intent پیدا نشد.' });
      const order = await manager.getRepository(Order).findOne({
        where: { id: transaction.orderId }, lock: { mode: 'pessimistic_write' },
      });
      if (!order) throw new NotFoundException({ code: 'ORDER_NOT_FOUND', error: 'سفارش تراکنش پیدا نشد.' });

      if (transaction.status === PaymentAttemptStatus.SUCCEEDED && order.paymentStatus === OrderPaymentStatus.PAID) {
        return { order, replayed: true, reverseRequired: false, manualReview: false };
      }
      if (transaction.provider !== evidence.provider || intent.provider !== evidence.provider) {
        throw new PaymentVerificationError('PAYMENT_PROVIDER_BINDING_MISMATCH', 'اطلاعات تأیید درگاه با تلاش پرداخت تطبیق ندارد.');
      }

      const replay = await transactionRepository.findOne({
        where: { provider: evidence.provider, referenceNumber: evidence.referenceNumber },
        lock: { mode: 'pessimistic_read' },
      });
      if (replay && replay.id !== transaction.id) {
        if (replay.orderId === order.id && intent.status === PaymentIntentStatus.SUCCEEDED) {
          transaction.status = PaymentAttemptStatus.FAILED_CONFIRMED;
          transaction.lastErrorCode = 'REFERENCE_DUPLICATE_SAME_ORDER';
          transaction.lastErrorMessage = 'این Callback همان پرداخت موفق ثبت‌شده را تکرار می‌کند.';
          transaction.errorCode = transaction.lastErrorCode;
          transaction.errorMessage = transaction.lastErrorMessage;
          await transactionRepository.save(transaction);
          return { order, replayed: true, reverseRequired: false, manualReview: false };
        }
        if (this.reviews) {
          await this.reviews.createInTransaction(manager, transaction, intent, order, 'REFERENCE_REPLAY_CROSS_ORDER', { referenceNumber: evidence.referenceNumber, existingAttemptId: replay.id });
        }
        return { order, replayed: false, reverseRequired: false, manualReview: true, reason: 'REFERENCE_REPLAY_CROSS_ORDER' };
      }

      transaction.referenceNumber = evidence.referenceNumber;
      transaction.rrn = evidence.rrn || null;
      transaction.traceNumber = evidence.traceNumber || null;
      transaction.responseCode = evidence.responseCode;
      transaction.verifiedAt = now;

      if (intent.status === PaymentIntentStatus.SUCCEEDED && intent.succeededAttemptId !== transaction.id) {
        transaction.status = PaymentAttemptStatus.REVERSE_PENDING;
        transaction.nextRetryAt = now;
        transaction.lastErrorCode = 'DUPLICATE_CHARGE';
        transaction.lastErrorMessage = 'تلاش دیگری همین Order را قبلاً پرداخت کرده است.';
        await transactionRepository.save(transaction);
        return { order, replayed: false, reverseRequired: true, manualReview: false, reason: 'DUPLICATE_CHARGE' };
      }

      try {
        validateProvider?.(transaction, order);
        if (transaction.gatewayToken !== evidence.token || transaction.terminalId !== evidence.merchantId) {
          throw new PaymentVerificationError('PAYMENT_PROVIDER_BINDING_MISMATCH', 'اطلاعات تأیید درگاه با تلاش پرداخت تطبیق ندارد.', true);
        }
        if (!evidence.referenceNumber || evidence.amountRial !== transaction.amountRial || evidence.amountRial !== order.amountRial ||
            evidence.orderNumber !== order.orderNumber || transaction.merchantOrderNumber !== order.orderNumber) {
          throw new PaymentVerificationError('PAYMENT_EVIDENCE_MISMATCH', 'رسید پرداخت با مبلغ یا شماره سفارش تطبیق ندارد.', true);
        }
        if (!isOrderFinalizable(order, now)) {
          throw new PaymentVerificationError('ORDER_NOT_FINALIZABLE', 'رزرو سفارش دیگر قابل نهایی‌سازی نیست.', true);
        }
      } catch (error: unknown) {
        if (error instanceof PaymentVerificationError && error.shouldReverse) {
          transaction.status = PaymentAttemptStatus.REVERSE_PENDING;
          transaction.nextRetryAt = now;
          transaction.lastErrorCode = error.code;
          transaction.lastErrorMessage = error.message;
          transaction.errorCode = error.code;
          transaction.errorMessage = error.message;
          await transactionRepository.save(transaction);
          if (intent.status !== PaymentIntentStatus.SUCCEEDED) {
            intent.status = PaymentIntentStatus.REVERSE_PENDING;
            intent.lastErrorCode = error.code;
            intent.lastErrorMessage = error.message;
            await manager.getRepository(PaymentIntent).save(intent);
          }
          if (order.paymentStatus !== OrderPaymentStatus.PAID) {
            order.paymentStatus = OrderPaymentStatus.REVERSE_PENDING;
            await manager.getRepository(Order).save(order);
          }
          return { order, replayed: false, reverseRequired: true, manualReview: false, reason: error.code };
        }
        throw error;
      }

      await this.orderLifecycle.markPaid(manager, order.id, now);
      transaction.status = PaymentAttemptStatus.SUCCEEDED;
      transaction.nextRetryAt = null;
      transaction.lastErrorCode = null;
      transaction.lastErrorMessage = null;
      transaction.errorCode = null;
      transaction.errorMessage = null;
      transaction.finalizedAt = now;
      transaction.paidAt = now;
      await transactionRepository.save(transaction);
      intent.status = PaymentIntentStatus.SUCCEEDED;
      intent.succeededAttemptId = transaction.id;
      intent.succeededAt = now;
      intent.lastErrorCode = null;
      intent.lastErrorMessage = null;
      await manager.getRepository(PaymentIntent).save(intent);
      await this.outbox?.enqueue(manager, [{
        dedupeKey: `payment.succeeded:${transaction.id}`,
        eventType: 'payment.succeeded',
        aggregateType: 'payment',
        aggregateId: transaction.id,
        payload: { paymentAttemptId: transaction.id, paymentIntentId: intent.id, orderId: order.id, referenceNumber: transaction.referenceNumber, rrn: transaction.rrn },
      }], now);
      await this.audit.record({
        action: 'payment.succeeded', entityType: 'payment', entityId: transaction.id,
        actorUserId: order.userId,
        trace: { requestId: 'payment-finalization', userId: order.userId, orderId: order.id, orderNumber: order.orderNumber, paymentTransactionId: transaction.id, provider: transaction.provider, attemptNumber: transaction.attemptNumber, status: transaction.status },
        details: { referenceNumber: transaction.referenceNumber, rrn: transaction.rrn, traceNumber: transaction.traceNumber },
      }, manager);
      return { order, replayed: false, reverseRequired: false, manualReview: false };
    });
  }
}
