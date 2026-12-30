import {
  ConflictException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { AuditService } from '../audit/audit.service';
import { InventoryReservationStatus } from '../common/enums/inventory-reservation-status.enum';
import { OrderStatus } from '../common/enums/order-status.enum';
import {
  OPEN_PAYMENT_ATTEMPT_STATUSES,
  PaymentAttemptStatus,
} from '../common/enums/payment-attempt-status.enum';
import { PaymentIntentStatus } from '../common/enums/payment-intent-status.enum';
import { OrderPaymentStatus } from '../common/enums/payment-status.enum';
import type { RequestTrace } from '../common/logging/request-context';
import {
  Order,
  OrderItem,
  PaymentCallbackEvent,
  PaymentIntent,
  PaymentTransaction,
} from '../entities/entities';
import { OutboxService } from '../outbox/outbox.service';
import { PaymentIntentService } from './payment-intent.service';
import { sepPaymentOperationKey, paymentOperationKey } from './payment-operation-key';

const BANK_RESOLUTION_PENDING = new Set<PaymentAttemptStatus>([
  ...OPEN_PAYMENT_ATTEMPT_STATUSES,
  // Manual review and a succeeded-attempt/projection drift must retain the
  // reservation until an explicit financial resolution is recorded.
  PaymentAttemptStatus.MANUAL_REVIEW,
  PaymentAttemptStatus.SUCCEEDED,
]);
const START_BLOCKING_STATUSES = new Set<PaymentAttemptStatus>([
  PaymentAttemptStatus.CREATED,
  PaymentAttemptStatus.TOKEN_REQUESTING,
  PaymentAttemptStatus.CALLBACK_RECEIVED,
  PaymentAttemptStatus.VERIFY_PENDING,
  PaymentAttemptStatus.VERIFYING,
  PaymentAttemptStatus.VERIFY_RETRY_PENDING,
  PaymentAttemptStatus.REVERSE_PENDING,
  PaymentAttemptStatus.REVERSE_RETRY_PENDING,
  PaymentAttemptStatus.MANUAL_REVIEW,
  PaymentAttemptStatus.SUCCEEDED,
]);
const DEFAULT_MIN_RESERVATION_WINDOW_MS = 90_000;
const DEFAULT_TOKEN_TTL_MS = 20 * 60_000;
export const DEFAULT_TOKEN_RESOLUTION_WINDOW_MS = 20 * 60_000;

export function isBankResolutionPending(
  attempt: Pick<PaymentTransaction, 'status'>,
): boolean {
  return BANK_RESOLUTION_PENDING.has(attempt.status);
}

export function hasBankEvidence(
  attempt: Pick<PaymentTransaction, 'status'> & Partial<Pick<PaymentTransaction,
    'gatewayToken' | 'referenceNumber' | 'callbackReceivedAt' | 'lastErrorCode'
  >>,
): boolean {
  // A terminal status is not enough by itself: older deployments may have
  // written failed/canceled from the browser callback. Only an explicit
  // server-to-server receipt decision proves that no charge exists.
  if (attempt.status === PaymentAttemptStatus.REVERSED) return false;

  const noChargeConfirmed = [
    'SEP_FAILED_CONFIRMED',
    'SEP_CANCELED_CONFIRMED',
    'SEP_RECEIPT_NO_CHARGE_CONFIRMED',
    'ZARINPAL_FAILED_CONFIRMED',
    'ZARINPAL_REQUEST_NO_CHARGE_CONFIRMED',
  ].includes(attempt.lastErrorCode ?? '');
  if (
    noChargeConfirmed &&
    !attempt.referenceNumber &&
    [
      PaymentAttemptStatus.FAILED_CONFIRMED,
      PaymentAttemptStatus.CANCELED_CONFIRMED,
      PaymentAttemptStatus.EXPIRED,
    ].includes(attempt.status)
  ) return false;
  return Boolean(
    attempt.gatewayToken ||
    attempt.referenceNumber ||
    attempt.callbackReceivedAt ||
    isBankResolutionPending(attempt),
  );
}

export function hasTerminalAttemptTokenWarning(
  attempt: Pick<PaymentTransaction, 'status' | 'gatewayToken'>,
): boolean {
  return (
    !isBankResolutionPending(attempt) &&
    attempt.status !== PaymentAttemptStatus.SUCCEEDED &&
    attempt.status !== PaymentAttemptStatus.REVERSED &&
    Boolean(attempt.gatewayToken)
  );
}

export interface AggregatePaymentState {
  intentStatus: PaymentIntentStatus;
  orderPaymentStatus: OrderPaymentStatus;
}

export function aggregatePaymentState(
  attempts: Array<Pick<PaymentTransaction,
    'status' | 'gatewayToken' | 'referenceNumber' | 'callbackReceivedAt' | 'lastErrorCode'
  >>,
): AggregatePaymentState {
  if (attempts.some((attempt) => attempt.status === PaymentAttemptStatus.SUCCEEDED)) {
    return { intentStatus: PaymentIntentStatus.SUCCEEDED, orderPaymentStatus: OrderPaymentStatus.PAID };
  }
  if (attempts.some((attempt) => attempt.status === PaymentAttemptStatus.MANUAL_REVIEW)) {
    return { intentStatus: PaymentIntentStatus.FINANCIAL_REVIEW, orderPaymentStatus: OrderPaymentStatus.FINANCIAL_REVIEW };
  }
  if (attempts.some((attempt) => [
    PaymentAttemptStatus.REVERSE_PENDING,
    PaymentAttemptStatus.REVERSE_RETRY_PENDING,
  ].includes(attempt.status))) {
    return { intentStatus: PaymentIntentStatus.REVERSE_PENDING, orderPaymentStatus: OrderPaymentStatus.REVERSE_PENDING };
  }
  if (attempts.some(hasBankEvidence)) {
    return { intentStatus: PaymentIntentStatus.PROCESSING, orderPaymentStatus: OrderPaymentStatus.PENDING };
  }
  if (
    attempts.some((attempt) => attempt.status === PaymentAttemptStatus.REVERSED) &&
    attempts.every((attempt) =>
      attempt.status === PaymentAttemptStatus.REVERSED ||
      ([
        PaymentAttemptStatus.FAILED_CONFIRMED,
        PaymentAttemptStatus.CANCELED_CONFIRMED,
        PaymentAttemptStatus.EXPIRED,
      ].includes(attempt.status) && !hasBankEvidence(attempt))
    )
  ) {
    return { intentStatus: PaymentIntentStatus.REVERSED, orderPaymentStatus: OrderPaymentStatus.REVERSED };
  }
  if (
    attempts.length > 0 &&
    attempts.every((attempt) => attempt.status === PaymentAttemptStatus.CANCELED_CONFIRMED)
  ) {
    return { intentStatus: PaymentIntentStatus.CANCELED, orderPaymentStatus: OrderPaymentStatus.CANCELED };
  }
  if (
    attempts.length > 0 &&
    attempts.every((attempt) => attempt.status === PaymentAttemptStatus.EXPIRED)
  ) {
    return { intentStatus: PaymentIntentStatus.EXPIRED, orderPaymentStatus: OrderPaymentStatus.FAILED };
  }
  return { intentStatus: PaymentIntentStatus.REQUIRES_PAYMENT, orderPaymentStatus: OrderPaymentStatus.FAILED };
}

export interface CreatedPaymentAttempt {
  transaction: PaymentTransaction;
  intent: PaymentIntent;
  order: Order;
  reused: boolean;
}

export interface PaymentCallbackSnapshot {
  token: string;
  state: string;
  status: string;
  terminalId: string;
  amountRial: string;
  orderNumber: string;
  referenceNumber: string;
  rrn: string;
  traceNumber: string;
}

export interface RecordedPaymentCallback {
  transaction: PaymentTransaction;
  order: Order;
  duplicate: boolean;
  shouldProcess: boolean;
}

@Injectable()
export class PaymentAttemptService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly audit: AuditService,
    @Optional() private readonly intents?: PaymentIntentService,
    @Optional() private readonly outbox?: OutboxService,
  ) {}

  async createAttempt(
    orderId: string,
    userId: string,
    terminalId: string,
    requestTrace: RequestTrace,
    now = new Date(),
    minReservationWindowMs = DEFAULT_MIN_RESERVATION_WINDOW_MS,
    provider: 'sep' | 'zarinpal' = 'sep',
  ): Promise<CreatedPaymentAttempt> {
    return this.dataSource.transaction(async (manager) => {
      const repository = manager.getRepository(PaymentTransaction);
      // Lock every existing Attempt before Intent and Order. An older unresolved
      // bank identity must never be hidden by a newer terminal Attempt.
      let allAttempts = await repository
        .createQueryBuilder('attempt')
        .where('attempt.orderId = :orderId', { orderId })
        .orderBy('attempt.attemptNumber', 'DESC')
        .setLock('pessimistic_write')
        .getMany();
      const observedOrder = await manager.getRepository(Order).findOne({
        where: { id: orderId, userId },
      });
      if (!observedOrder) {
        throw new NotFoundException({ code: 'NOT_FOUND', error: 'سفارش پیدا نشد.' });
      }
      this.assertPayable(observedOrder, now, minReservationWindowMs);

      // Global financial lock order: Attempt -> Intent -> Order.
      const intent = await this.requireIntents().getOrCreate(manager, observedOrder);
      const order = await manager.getRepository(Order).findOne({
        where: { id: orderId, userId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!order) {
        throw new NotFoundException({ code: 'NOT_FOUND', error: 'سفارش پیدا نشد.' });
      }
      this.assertPayable(order, now, minReservationWindowMs);
      await this.assertSnapshotExists(manager, order);

      if (intent.amountRial !== order.amountRial || intent.provider !== provider || (order.paymentProvider ?? 'sep') !== provider) {
        throw new ConflictException({
          code: 'PAYMENT_INTENT_MISMATCH',
          error: 'Payment Intent با Snapshot سفارش تطبیق ندارد.',
        });
      }
      if (intent.status === PaymentIntentStatus.SUCCEEDED) {
        throw new ConflictException({ code: 'ORDER_ALREADY_PAID', error: 'این سفارش قبلاً پرداخت شده است.' });
      }
      if ([
        PaymentIntentStatus.FINANCIAL_REVIEW,
        PaymentIntentStatus.REVERSE_PENDING,
      ].includes(intent.status)) {
        throw new ConflictException({
          code: 'PAYMENT_RESOLUTION_REQUIRED',
          error: 'وضعیت مالی سفارش هنوز تعیین تکلیف نشده است.',
        });
      }
      if ([
        PaymentIntentStatus.REVERSED,
        PaymentIntentStatus.REFUNDED,
      ].includes(intent.status)) {
        throw new ConflictException({
          code: 'PAYMENT_INTENT_CLOSED',
          error: 'Payment Intent این سفارش بسته شده است.',
        });
      }

      // If this was the first start, a concurrent transaction may have committed
      // while this one waited for the Intent lock. Refresh under the serialized
      // Intent before deciding to create another Attempt.
      if (allAttempts.length === 0) {
        allAttempts = await repository.find({
          where: { orderId },
          order: { attemptNumber: 'DESC' },
        });
      }
      const latest = allAttempts[0] ?? null;

      for (const attempt of allAttempts) {
        if (
          [PaymentAttemptStatus.TOKEN_READY, PaymentAttemptStatus.REDIRECTED].includes(attempt.status) &&
          !this.hasReusableToken(attempt, now)
        ) {
          attempt.status = PaymentAttemptStatus.EXPIRED;
          attempt.failedAt = now;
          attempt.nextRetryAt = null;
          attempt.lastErrorCode = 'PAYMENT_TOKEN_EXPIRED';
          attempt.lastErrorMessage = 'توکن قبلی پیش از استفاده منقضی شد.';
          attempt.errorCode = attempt.lastErrorCode;
          attempt.errorMessage = attempt.lastErrorMessage;
          await repository.save(attempt);
        }
      }

      // Resolve callbacks, Verify and Reverse before ever reusing another token.
      if (provider === 'zarinpal' && allAttempts.some((attempt) => hasBankEvidence(attempt) && !this.hasReusableToken(attempt, now))) {
        throw new ConflictException({ code: 'PAYMENT_ATTEMPT_IN_PROGRESS', error: 'تلاش قبلی زرین‌پال هنوز تعیین تکلیف نشده است.' });
      }
      const blocking = allAttempts.find((attempt) => START_BLOCKING_STATUSES.has(attempt.status));
      if (blocking) {
        const tokenResolutionExpired =
          blocking.status === PaymentAttemptStatus.TOKEN_REQUESTING &&
          !blocking.gatewayToken &&
          blocking.tokenResolutionDeadline !== null &&
          blocking.tokenResolutionDeadline <= now;
        if (!tokenResolutionExpired) {
          throw new ConflictException({
            code: 'PAYMENT_ATTEMPT_IN_PROGRESS',
            error: 'یک تلاش پرداخت برای این سفارش در حال تعیین وضعیت است.',
            paymentTransactionId: blocking.id,
            attemptNumber: blocking.attemptNumber,
          });
        }
        blocking.status = PaymentAttemptStatus.EXPIRED;
        blocking.failedAt = now;
        blocking.nextRetryAt = null;
        blocking.lastErrorCode = 'TOKEN_RESOLUTION_DEADLINE_EXCEEDED';
        blocking.lastErrorMessage = 'مهلت بازیابی پاسخ Token پایان یافت و هیچ شناسه بانکی دریافت نشد.';
        blocking.errorCode = blocking.lastErrorCode;
        blocking.errorMessage = blocking.lastErrorMessage;
        await repository.save(blocking);
      }

      const reusable = allAttempts.find((attempt) => this.hasReusableToken(attempt, now));
      if (reusable) {
        return { transaction: reusable, intent, order, reused: true };
      }

      intent.status = PaymentIntentStatus.PROCESSING;
      intent.lastErrorCode = null;
      intent.lastErrorMessage = null;
      await manager.getRepository(PaymentIntent).save(intent);

      const transaction = await repository.save(repository.create({
        intentId: intent.id,
        orderId: order.id,
        attemptNumber: (latest?.attemptNumber ?? 0) + 1,
        provider,
        status: PaymentAttemptStatus.TOKEN_REQUESTING,
        amountRial: order.amountRial,
        terminalId,
        merchantOrderNumber: order.orderNumber,
        gatewayToken: null,
        redirectUrl: null,
        tokenExpiresAt: null,
        authority: null,
        referenceNumber: null,
        rrn: null,
        traceNumber: null,
        responseCode: null,
        errorCode: null,
        errorMessage: null,
        lastErrorCode: null,
        lastErrorMessage: null,
        tokenRequestedAt: now,
        tokenReceivedAt: null,
        tokenAttemptCount: 0,
        tokenOperationKey: null,
        tokenResolutionDeadline: this.tokenResolutionDeadline(order, now),
        redirectedAt: null,
        callbackReceivedAt: null,
        verifyAttemptCount: 0,
        verifyOperationKey: null,
        reverseAttemptCount: 0,
        reverseOperationKey: null,
        nextRetryAt: new Date(now.getTime() + 5 * 60_000),
        verifiedAt: null,
        finalizedAt: null,
        paidAt: null,
        failedAt: null,
        canceledAt: null,
        gatewayRequest: null,
        gatewayResponse: null,
        callbackPayload: null,
      }));
      order.paymentStatus = OrderPaymentStatus.PENDING;
      await manager.getRepository(Order).save(order);
      await this.audit.record({
        action: 'payment.started',
        entityType: 'payment',
        entityId: transaction.id,
        actorUserId: userId,
        trace: this.paymentTrace(requestTrace, order, transaction),
      }, manager);
      return { transaction, intent, order, reused: false };
    });
  }

  async orderProvider(orderId: string, userId: string): Promise<string> {
    const order = await this.dataSource.getRepository(Order).findOneBy({ id: orderId, userId });
    if (!order) throw new NotFoundException({ code: 'NOT_FOUND', error: 'سفارش پیدا نشد.' });
    return order.paymentProvider ?? 'sep';
  }

  async saveGatewayRequest(transactionId: string, request: unknown): Promise<void> {
    await this.dataSource.transaction(async (manager) => {
      const transaction = await this.lockTransaction(manager, transactionId, true);
      transaction.gatewayRequest = request;
      const requestedAt = new Date();
      transaction.nextRetryAt = new Date(requestedAt.getTime() + 5 * 60_000);
      transaction.tokenRequestedAt ??= requestedAt;
      transaction.tokenAttemptCount = (transaction.tokenAttemptCount ?? 0) + 1;
      transaction.tokenOperationKey = paymentOperationKey(
        transaction.provider, transaction.id,
        'token',
        transaction.tokenAttemptCount,
      );
      transaction.tokenResolutionDeadline ??= this.tokenResolutionDeadline(transaction.order, requestedAt);
      transaction.status = PaymentAttemptStatus.TOKEN_REQUESTING;
      await manager.getRepository(PaymentTransaction).save(transaction);
    });
  }

  async markTokenReceived(
    transactionId: string,
    gatewayToken: string,
    response: unknown,
    receivedAt = new Date(),
    redirectUrl: string | null = null,
    tokenExpiresAt: Date | null = null,
  ): Promise<PaymentTransaction> {
    return this.dataSource.transaction(async (manager) => {
      const repository = manager.getRepository(PaymentTransaction);
      const transaction = await this.lockTransaction(manager, transactionId);
      if ([PaymentAttemptStatus.SUCCEEDED, PaymentAttemptStatus.REVERSED].includes(transaction.status)) return transaction;
      const resolvedExpiry = tokenExpiresAt ?? new Date(receivedAt.getTime() + DEFAULT_TOKEN_TTL_MS);

      if (transaction.gatewayToken && transaction.gatewayToken !== gatewayToken) {
        // Lost-response recovery can race with the callback of the first Token:
        // the callback binds Token A while an in-flight retry returns Token B.
        // Never overwrite A. Persist B as a separate bank identity so either
        // eventual charge is finalized or reversed exactly once.
        const existing = await repository.findOne({
          where: { provider: transaction.provider, gatewayToken },
          lock: { mode: 'pessimistic_write' },
        });
        if (existing) return existing;
        const attempts = await repository.find({
          where: { orderId: transaction.orderId },
          order: { attemptNumber: 'DESC' },
          lock: { mode: 'pessimistic_write' },
        });
        const sourceOperationKey = transaction.tokenOperationKey;
        let split = await repository.save(repository.create({
          intentId: transaction.intentId,
          orderId: transaction.orderId,
          attemptNumber: (attempts[0]?.attemptNumber ?? transaction.attemptNumber) + 1,
          provider: transaction.provider,
          status: PaymentAttemptStatus.TOKEN_READY,
          amountRial: transaction.amountRial,
          terminalId: transaction.terminalId,
          merchantOrderNumber: transaction.merchantOrderNumber,
          gatewayToken,
          redirectUrl,
          tokenExpiresAt: resolvedExpiry,
          authority: null,
          referenceNumber: null,
          rrn: null,
          traceNumber: null,
          responseCode: null,
          errorCode: null,
          errorMessage: null,
          lastErrorCode: null,
          lastErrorMessage: null,
          tokenRequestedAt: transaction.tokenRequestedAt,
          tokenReceivedAt: receivedAt,
          tokenAttemptCount: 1,
          tokenOperationKey: null,
          tokenResolutionDeadline: transaction.tokenResolutionDeadline,
          redirectedAt: null,
          callbackReceivedAt: null,
          verifyAttemptCount: 0,
          verifyOperationKey: null,
          reverseAttemptCount: 0,
          reverseOperationKey: null,
          nextRetryAt: resolvedExpiry,
          verifiedAt: null,
          finalizedAt: null,
          paidAt: null,
          failedAt: null,
          canceledAt: null,
          gatewayRequest: transaction.gatewayRequest,
          gatewayResponse: {
            token: response,
            splitFromAttemptId: transaction.id,
            sourceOperationKey,
            reason: 'lost_token_response_race',
          },
          callbackPayload: null,
        }));
        // The recovered bank identity receives its own durable operation key.
        // Never copy the source row's unique key to another Attempt.
        split.tokenOperationKey = paymentOperationKey(split.provider, split.id, 'token', 1);
        split = await repository.save(split);
        return split;
      }

      transaction.gatewayToken = gatewayToken;
      if (!transaction.tokenOperationKey) {
        transaction.tokenAttemptCount = Math.max(transaction.tokenAttemptCount ?? 0, 1);
        transaction.tokenOperationKey = paymentOperationKey(
          transaction.provider, transaction.id,
          'token',
          transaction.tokenAttemptCount,
        );
      }
      transaction.redirectUrl = redirectUrl ?? transaction.redirectUrl;
      transaction.tokenExpiresAt ??= resolvedExpiry;
      transaction.gatewayResponse = this.mergeGatewayResponse(transaction.gatewayResponse, 'token', response);
      transaction.tokenReceivedAt ??= receivedAt;
      // A duplicate/late Token response must not move Callback/Verify/Reverse
      // state backwards to TOKEN_READY. Only the pre-redirect token states may
      // make this transition.
      if ([
        PaymentAttemptStatus.CREATED,
        PaymentAttemptStatus.TOKEN_REQUESTING,
        PaymentAttemptStatus.TOKEN_READY,
      ].includes(transaction.status)) {
        transaction.status = PaymentAttemptStatus.TOKEN_READY;
        transaction.nextRetryAt = transaction.tokenExpiresAt;
      }
      transaction.lastErrorCode = null;
      transaction.lastErrorMessage = null;
      await repository.save(transaction);
      return transaction;
    });
  }

  async markRedirected(transactionId: string, redirectedAt = new Date()): Promise<PaymentTransaction> {
    return this.dataSource.transaction(async (manager) => {
      const transaction = await this.lockTransaction(manager, transactionId);
      if (transaction.status === PaymentAttemptStatus.TOKEN_READY) {
        transaction.status = PaymentAttemptStatus.REDIRECTED;
        transaction.redirectedAt = redirectedAt;
        await manager.getRepository(PaymentTransaction).save(transaction);
      }
      return transaction;
    });
  }

  async markTokenWindowExpiredForResolution(
    transactionId: string,
    now = new Date(),
  ): Promise<void> {
    await this.dataSource.transaction(async (manager) => {
      const transaction = await this.lockTransaction(manager, transactionId);
      if (![PaymentAttemptStatus.TOKEN_READY, PaymentAttemptStatus.REDIRECTED].includes(transaction.status)) return;
      transaction.status = PaymentAttemptStatus.EXPIRED;
      transaction.failedAt = now;
      transaction.nextRetryAt = null;
      transaction.lastErrorCode = 'SEP_TOKEN_WINDOW_EXPIRED';
      transaction.lastErrorMessage = 'مهلت Token بدون دریافت Callback پایان یافت و سفارش باید تعیین وضعیت شود.';
      transaction.errorCode = transaction.lastErrorCode;
      transaction.errorMessage = transaction.lastErrorMessage;
      await manager.getRepository(PaymentTransaction).save(transaction);
    });
  }

  async markTokenRetryExhaustedNoCharge(
    transactionId: string,
    now = new Date(),
  ): Promise<boolean> {
    return this.dataSource.transaction(async (manager) => {
      const repository = manager.getRepository(PaymentTransaction);
      const observed = await repository.findOne({ where: { id: transactionId } });
      if (!observed) return false;
      const attempts = await repository.find({
        where: { orderId: observed.orderId },
        order: { attemptNumber: 'ASC' },
        lock: { mode: 'pessimistic_write' },
      });
      const transaction = attempts.find((candidate) => candidate.id === transactionId);
      if (!transaction) return false;
      if (
        transaction.status !== PaymentAttemptStatus.TOKEN_REQUESTING ||
        transaction.gatewayToken ||
        transaction.referenceNumber ||
        transaction.callbackReceivedAt
      ) return false;

      const intent = await this.requireIntents().lock(manager, transaction.intentId);
      const order = await manager.getRepository(Order).findOne({
        where: { id: transaction.orderId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!order) return false;

      transaction.status = PaymentAttemptStatus.EXPIRED;
      transaction.failedAt = now;
      transaction.nextRetryAt = null;
      this.setError(
        transaction,
        'SEP_TOKEN_RETRY_EXHAUSTED_NO_BANK_IDENTITY',
        'مهلت بازیابی Token بدون ایجاد شناسه بانکی پایان یافت.',
      );
      await repository.save(transaction);

      const aggregate = aggregatePaymentState(attempts);
      await this.requireIntents().save(manager, intent, aggregate.intentStatus, {
        code: transaction.lastErrorCode!,
        message: transaction.lastErrorMessage!,
      }, now);
      if (order.paymentStatus !== OrderPaymentStatus.PAID) {
        order.paymentStatus = aggregate.orderPaymentStatus;
        await manager.getRepository(Order).save(order);
      }
      await this.audit.record({
        action: 'payment.token_retry_exhausted',
        entityType: 'payment',
        entityId: transaction.id,
        actorUserId: order.userId,
        trace: this.paymentTrace({ requestId: 'payment-token-recovery' }, order, transaction),
        details: {
          tokenAttemptCount: transaction.tokenAttemptCount,
          tokenResolutionDeadline: transaction.tokenResolutionDeadline?.toISOString() ?? null,
        },
      }, manager);
      return true;
    });
  }

  async beginTokenRetry(
    transactionId: string,
    maxAttempts: number,
    now = new Date(),
  ): Promise<PaymentTransaction | null> {
    return this.dataSource.transaction(async (manager) => {
      const transaction = await this.lockTransaction(manager, transactionId, true);
      if (transaction.status !== PaymentAttemptStatus.TOKEN_REQUESTING) return null;
      if (
        transaction.gatewayToken ||
        transaction.tokenAttemptCount >= maxAttempts ||
        (transaction.tokenResolutionDeadline !== null && transaction.tokenResolutionDeadline <= now)
      ) return null;
      transaction.tokenAttemptCount = (transaction.tokenAttemptCount ?? 0) + 1;
      transaction.tokenOperationKey = paymentOperationKey(
        transaction.provider, transaction.id,
        'token',
        transaction.tokenAttemptCount,
      );
      // Temporary lease: another instance cannot issue the same retry while the
      // outbound request is in flight.
      transaction.nextRetryAt = new Date(now.getTime() + 5 * 60_000);
      await manager.getRepository(PaymentTransaction).save(transaction);
      return transaction;
    });
  }

  async markTokenRetry(
    transactionId: string,
    errorCode: string,
    errorMessage: string,
    providerResponse: unknown,
    nextRetryAt: Date,
  ): Promise<void> {
    await this.dataSource.transaction(async (manager) => {
      const transaction = await this.lockTransaction(manager, transactionId);
      transaction.status = PaymentAttemptStatus.TOKEN_REQUESTING;
      transaction.nextRetryAt = nextRetryAt;
      this.setError(transaction, errorCode, errorMessage);
      transaction.gatewayResponse = this.mergeGatewayResponse(transaction.gatewayResponse, 'tokenError', providerResponse);
      await manager.getRepository(PaymentTransaction).save(transaction);
      const intent = await this.requireIntents().lock(manager, transaction.intentId);
      await this.requireIntents().save(manager, intent, PaymentIntentStatus.PROCESSING, { code: errorCode, message: errorMessage });
    });
  }

  findByGatewayToken(gatewayToken: string, provider = 'sep'): Promise<PaymentTransaction | null> {
    return this.dataSource.getRepository(PaymentTransaction).findOne({
      where: { provider, gatewayToken },
      relations: { order: true, intent: true },
    });
  }

  async adoptRecoveredToken(
    orderNumber: string,
    gatewayToken: string,
    source: 'server_receipt',
  ): Promise<PaymentTransaction | null> {
    // The public callback is untrusted. This method may only be called after
    // SEP's server-to-server receipt has bound Token and ResNum.
    if (source !== 'server_receipt') return null;
    return this.dataSource.transaction(async (manager) => {
      const observedOrder = await manager.getRepository(Order).findOne({ where: { orderNumber } });
      if (!observedOrder) return null;
      const repository = manager.getRepository(PaymentTransaction);
      const latest = await repository.findOne({
        where: { orderId: observedOrder.id },
        order: { attemptNumber: 'DESC' },
        lock: { mode: 'pessimistic_write' },
      });
      if (!latest || latest.merchantOrderNumber !== orderNumber) return null;
      const intent = await manager.getRepository(PaymentIntent).findOne({
        where: { id: latest.intentId }, lock: { mode: 'pessimistic_write' },
      });
      const order = await manager.getRepository(Order).findOne({
        where: { id: observedOrder.id }, lock: { mode: 'pessimistic_write' },
      });
      if (!intent || !order) return null;
      const now = new Date();

      if (!latest.gatewayToken && [
        PaymentAttemptStatus.CREATED,
        PaymentAttemptStatus.TOKEN_REQUESTING,
      ].includes(latest.status)) {
        latest.gatewayToken = gatewayToken;
        latest.tokenAttemptCount = Math.max(latest.tokenAttemptCount ?? 0, 1);
        latest.tokenOperationKey ??= sepPaymentOperationKey(
          latest.id,
          'token',
          latest.tokenAttemptCount,
        );
        latest.tokenReceivedAt = now;
        latest.tokenExpiresAt = new Date(now.getTime() + DEFAULT_TOKEN_TTL_MS);
        latest.status = PaymentAttemptStatus.CALLBACK_RECEIVED;
        await repository.save(latest);
        latest.order = order;
        return latest;
      }
      if (latest.gatewayToken === gatewayToken) {
        if (!latest.tokenOperationKey) {
          latest.tokenAttemptCount = Math.max(latest.tokenAttemptCount ?? 0, 1);
          latest.tokenOperationKey = sepPaymentOperationKey(
            latest.id,
            'token',
            latest.tokenAttemptCount,
          );
          await repository.save(latest);
        }
        latest.order = order;
        return latest;
      }

      // A token request may have succeeded at SEP after our connection was
      // lost, while a recovery retry later returned another token. Preserve
      // both bank identities as independent attempts so an eventual second
      // charge is deterministically reversed.
      let recovered = await repository.save(repository.create({
        intentId: intent.id,
        orderId: order.id,
        attemptNumber: latest.attemptNumber + 1,
        provider: 'sep',
        status: PaymentAttemptStatus.CALLBACK_RECEIVED,
        amountRial: order.amountRial,
        terminalId: latest.terminalId,
        merchantOrderNumber: order.orderNumber,
        gatewayToken,
        redirectUrl: latest.redirectUrl,
        tokenExpiresAt: new Date(now.getTime() + DEFAULT_TOKEN_TTL_MS),
        authority: null,
        referenceNumber: null,
        rrn: null,
        traceNumber: null,
        responseCode: null,
        errorCode: null,
        errorMessage: null,
        lastErrorCode: null,
        lastErrorMessage: null,
        tokenRequestedAt: latest.tokenRequestedAt,
        tokenReceivedAt: now,
        tokenAttemptCount: 1,
        tokenOperationKey: null,
        tokenResolutionDeadline: new Date(now.getTime() + DEFAULT_TOKEN_RESOLUTION_WINDOW_MS),
        redirectedAt: null,
        callbackReceivedAt: null,
        verifyAttemptCount: 0,
        verifyOperationKey: null,
        reverseAttemptCount: 0,
        reverseOperationKey: null,
        nextRetryAt: now,
        verifiedAt: null,
        finalizedAt: null,
        paidAt: null,
        failedAt: null,
        canceledAt: null,
        gatewayRequest: latest.gatewayRequest,
        gatewayResponse: { recoveredFromLostTokenResponse: true },
        callbackPayload: null,
      }));
      recovered.tokenOperationKey = sepPaymentOperationKey(recovered.id, 'token', 1);
      recovered = await repository.save(recovered);
      await this.audit.record({
        action: 'payment.token_response_recovered',
        entityType: 'payment',
        entityId: recovered.id,
        actorUserId: order.userId,
        trace: this.paymentTrace({ requestId: 'sep-callback-worker' }, order, recovered),
        details: { previousAttemptId: latest.id },
      }, manager);
      recovered.order = order;
      return recovered;
    });
  }

  async recordUnknownCallback(payload: unknown, provider = 'sep'): Promise<void> {
    const repository = this.dataSource.getRepository(PaymentCallbackEvent);
    await repository.save(repository.create({
      paymentTransactionId: null,
      provider,
      payload,
      duplicate: false,
    }));
  }

  async recordCallback(
    transactionId: string,
    payload: unknown,
    callback: PaymentCallbackSnapshot,
  ): Promise<RecordedPaymentCallback> {
    return this.recordCallbackFromInbox(transactionId, payload, callback);
  }

  async recordCallbackFromInbox(
    transactionId: string,
    payload: unknown,
    callback: PaymentCallbackSnapshot,
  ): Promise<RecordedPaymentCallback> {
    return this.dataSource.transaction(async (manager) => {
      const transaction = await this.lockTransaction(manager, transactionId, true);
      const duplicate = transaction.callbackReceivedAt !== null;
      await manager.getRepository(PaymentCallbackEvent).save(
        manager.getRepository(PaymentCallbackEvent).create({
          paymentTransactionId: transaction.id,
          provider: transaction.provider,
          payload,
          duplicate,
        }),
      );
      if (![PaymentAttemptStatus.SUCCEEDED, PaymentAttemptStatus.REVERSED].includes(transaction.status)) {
        transaction.callbackPayload = payload;
        transaction.callbackReceivedAt ??= new Date();
        transaction.responseCode = callback.status || transaction.responseCode;
        transaction.rrn = callback.rrn || transaction.rrn;
        transaction.traceNumber = callback.traceNumber || transaction.traceNumber;
        if (![PaymentAttemptStatus.VERIFYING, PaymentAttemptStatus.MANUAL_REVIEW, PaymentAttemptStatus.REVERSE_PENDING, PaymentAttemptStatus.REVERSE_RETRY_PENDING].includes(transaction.status)) {
          transaction.status = callback.referenceNumber
            ? PaymentAttemptStatus.VERIFY_PENDING
            : PaymentAttemptStatus.CALLBACK_RECEIVED;
          transaction.nextRetryAt = new Date();
        }
        await manager.getRepository(PaymentTransaction).save(transaction);
      }
      await this.audit.record({
        action: duplicate ? 'payment.callback_replayed' : 'payment.callback_received',
        entityType: 'payment',
        entityId: transaction.id,
        actorUserId: transaction.order.userId,
        trace: this.paymentTrace({ requestId: 'sep-callback-worker' }, transaction.order, transaction),
      }, manager);
      return {
        transaction,
        order: transaction.order,
        duplicate,
        shouldProcess: ![PaymentAttemptStatus.SUCCEEDED, PaymentAttemptStatus.REVERSED].includes(transaction.status),
      };
    });
  }

  async beginVerify(
    transactionId: string,
    allowManualReview = false,
  ): Promise<PaymentTransaction | null> {
    return this.dataSource.transaction(async (manager) => {
      const transaction = await this.lockTransaction(manager, transactionId, true);
      if (
        [PaymentAttemptStatus.SUCCEEDED, PaymentAttemptStatus.REVERSED].includes(transaction.status) ||
        (transaction.status === PaymentAttemptStatus.MANUAL_REVIEW && !allowManualReview)
      ) return null;
      if (
        transaction.status === PaymentAttemptStatus.VERIFYING &&
        transaction.nextRetryAt &&
        transaction.nextRetryAt > new Date()
      ) return null;
      transaction.status = PaymentAttemptStatus.VERIFYING;
      transaction.verifyAttemptCount += 1;
      transaction.verifyOperationKey = paymentOperationKey(
        transaction.provider, transaction.id,
        'verify',
        transaction.verifyAttemptCount,
      );
      transaction.nextRetryAt = new Date(Date.now() + 5 * 60_000);
      await manager.getRepository(PaymentTransaction).save(transaction);
      return transaction;
    });
  }

  async markVerifying(transactionId: string): Promise<void> {
    await this.beginVerify(transactionId);
  }

  async storeReceiptResponse(transactionId: string, response: unknown): Promise<void> {
    await this.mergeAndSaveGatewayResponse(transactionId, 'receipt', response);
  }

  async storeVerifyResponse(transactionId: string, response: unknown): Promise<void> {
    await this.mergeAndSaveGatewayResponse(transactionId, 'verify', response);
  }

  async storeReverseResponse(transactionId: string, response: unknown): Promise<void> {
    await this.mergeAndSaveGatewayResponse(transactionId, 'reverse', response);
  }

  async scheduleVerifyRetry(
    transactionId: string,
    errorCode: string,
    errorMessage: string,
    providerResponse: unknown,
    nextRetryAt: Date,
  ): Promise<void> {
    await this.dataSource.transaction(async (manager) => {
      const transaction = await this.lockTransaction(manager, transactionId);
      if (transaction.status === PaymentAttemptStatus.SUCCEEDED) return;
      transaction.status = PaymentAttemptStatus.VERIFY_RETRY_PENDING;
      transaction.nextRetryAt = nextRetryAt;
      this.setError(transaction, errorCode, errorMessage);
      transaction.gatewayResponse = this.mergeGatewayResponse(transaction.gatewayResponse, 'verifyError', providerResponse);
      await manager.getRepository(PaymentTransaction).save(transaction);
    });
  }

  async markFailed(
    transactionId: string,
    errorCode: string,
    errorMessage: string,
    providerResponse: unknown = null,
    failedAt = new Date(),
  ): Promise<void> {
    await this.finishConfirmed(transactionId, PaymentAttemptStatus.FAILED_CONFIRMED, OrderPaymentStatus.FAILED, errorCode, errorMessage, providerResponse, failedAt);
  }

  async markCanceled(
    transactionId: string,
    errorCode: string,
    errorMessage: string,
    canceledAt = new Date(),
  ): Promise<void> {
    await this.finishConfirmed(transactionId, PaymentAttemptStatus.CANCELED_CONFIRMED, OrderPaymentStatus.CANCELED, errorCode, errorMessage, null, canceledAt);
  }

  async markExpired(transactionId: string, now = new Date()): Promise<void> {
    await this.finishConfirmed(transactionId, PaymentAttemptStatus.EXPIRED, OrderPaymentStatus.FAILED, 'PAYMENT_ATTEMPT_EXPIRED', 'مهلت تعیین وضعیت تلاش پرداخت پایان یافت.', null, now);
  }

  async findReusableRedirect(
    orderId: string,
    userId: string,
    now = new Date(),
  ): Promise<PaymentTransaction> {
    return this.dataSource.transaction(async (manager) => {
      const repository = manager.getRepository(PaymentTransaction);
      const attempts = await repository.find({
        where: { orderId },
        order: { attemptNumber: 'DESC' },
        lock: { mode: 'pessimistic_write' },
      });
      const order = await manager.getRepository(Order).findOne({
        where: { id: orderId, userId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!order) {
        throw new NotFoundException({ code: 'NOT_FOUND', error: 'سفارش پیدا نشد.' });
      }
      if (order.status === OrderStatus.PAID || order.paymentStatus === OrderPaymentStatus.PAID) {
        throw new ConflictException({ code: 'ORDER_ALREADY_PAID', error: 'این سفارش قبلاً پرداخت شده است.' });
      }
      if ([OrderPaymentStatus.FINANCIAL_REVIEW, OrderPaymentStatus.REVERSE_PENDING].includes(order.paymentStatus)) {
        throw new ConflictException({ code: 'PAYMENT_RESOLUTION_REQUIRED', error: 'وضعیت مالی سفارش هنوز تعیین تکلیف نشده است.' });
      }
      if (
        order.status !== OrderStatus.PENDING_PAYMENT ||
        order.inventoryReservationStatus !== InventoryReservationStatus.RESERVED ||
        order.reservationExpiresAt === null ||
        order.reservationExpiresAt <= now
      ) {
        throw new ConflictException({
          code: 'ORDER_NOT_PAYABLE',
          error: 'این سفارش یا Reservation آن دیگر برای ادامه پرداخت معتبر نیست.',
        });
      }
      const reusable = attempts.find((attempt) => this.hasReusableToken(attempt, now));
      if (reusable) return reusable;
      const unresolved = attempts.find((attempt) => isBankResolutionPending(attempt));
      if (unresolved) {
        throw new ConflictException({
          code: 'PAYMENT_ATTEMPT_IN_PROGRESS',
          error: 'تلاش پرداخت در حال بازیابی یا تعیین وضعیت است.',
        });
      }
      throw new ConflictException({
        code: 'PAYMENT_RETRY_REQUIRED',
        error: 'Token معتبر برای Resume وجود ندارد؛ تلاش جدید را با POST retry ایجاد کنید.',
      });
    });
  }

  async getById(id: string): Promise<PaymentTransaction | null> {
    return this.dataSource.getRepository(PaymentTransaction).findOne({
      where: { id },
      relations: { order: true, intent: true },
    });
  }

  async getAllByOrder(orderId: string): Promise<PaymentTransaction[]> {
    return this.dataSource.getRepository(PaymentTransaction).find({
      where: { orderId },
      order: { attemptNumber: 'DESC' },
      relations: { order: true, intent: true },
    });
  }

  async getLatestByOrder(orderId: string): Promise<PaymentTransaction | null> {
    return this.dataSource.getRepository(PaymentTransaction).findOne({
      where: { orderId },
      order: { attemptNumber: 'DESC' },
      relations: { order: true, intent: true },
    });
  }

  private async finishConfirmed(
    transactionId: string,
    attemptStatus: PaymentAttemptStatus.FAILED_CONFIRMED | PaymentAttemptStatus.CANCELED_CONFIRMED | PaymentAttemptStatus.EXPIRED,
    orderPaymentStatus: OrderPaymentStatus,
    errorCode: string,
    errorMessage: string,
    providerResponse: unknown,
    changedAt: Date,
  ): Promise<void> {
    await this.dataSource.transaction(async (manager) => {
      const repository = manager.getRepository(PaymentTransaction);
      const observed = await repository.findOne({ where: { id: transactionId } });
      if (!observed) {
        throw new NotFoundException({
          code: 'PAYMENT_TRANSACTION_NOT_FOUND',
          error: 'تراکنش پرداخت پیدا نشد.',
        });
      }
      // Global financial lock order: every Attempt -> Intent -> Order. An
      // individual failed/canceled Attempt must not overwrite an Intent while
      // another Attempt is still being verified, reversed or reviewed.
      const attempts = await repository.find({
        where: { orderId: observed.orderId },
        order: { attemptNumber: 'ASC' },
        lock: { mode: 'pessimistic_write' },
      });
      const transaction = attempts.find((candidate) => candidate.id === transactionId);
      if (!transaction) {
        throw new NotFoundException({
          code: 'PAYMENT_TRANSACTION_NOT_FOUND',
          error: 'تراکنش پرداخت پیدا نشد.',
        });
      }
      if ([PaymentAttemptStatus.SUCCEEDED, PaymentAttemptStatus.REVERSED].includes(transaction.status)) return;
      const intent = await this.requireIntents().lock(manager, transaction.intentId);
      const order = await manager.getRepository(Order).findOne({
        where: { id: transaction.orderId }, lock: { mode: 'pessimistic_write' },
      });
      if (!order) {
        throw new NotFoundException({ code: 'ORDER_NOT_FOUND', error: 'سفارش تراکنش پیدا نشد.' });
      }

      transaction.status = attemptStatus;
      transaction.nextRetryAt = null;
      this.setError(transaction, errorCode, errorMessage);
      if (attemptStatus === PaymentAttemptStatus.CANCELED_CONFIRMED) transaction.canceledAt = changedAt;
      else transaction.failedAt = changedAt;
      if (providerResponse !== null) {
        transaction.gatewayResponse = this.mergeGatewayResponse(transaction.gatewayResponse, 'confirmedFailure', providerResponse);
      }
      await repository.save(transaction);

      if (intent.status !== PaymentIntentStatus.SUCCEEDED) {
        const aggregate = aggregatePaymentState(attempts);
        await this.requireIntents().save(manager, intent, aggregate.intentStatus, {
          code: errorCode,
          message: errorMessage,
        }, changedAt);
        if (order.paymentStatus !== OrderPaymentStatus.PAID) {
          order.paymentStatus = aggregate.orderPaymentStatus ?? orderPaymentStatus;
          await manager.getRepository(Order).save(order);
        }
      }

      const eventType = attemptStatus === PaymentAttemptStatus.CANCELED_CONFIRMED
        ? 'payment.canceled_confirmed'
        : 'payment.failed_confirmed';
      await this.outbox?.enqueue(manager, [{
        dedupeKey: `${eventType}:${transaction.id}`,
        eventType,
        aggregateType: 'payment',
        aggregateId: transaction.id,
        payload: { paymentAttemptId: transaction.id, paymentIntentId: intent.id, orderId: order.id, errorCode },
      }], changedAt);
      await this.audit.record({
        action: eventType,
        entityType: 'payment',
        entityId: transaction.id,
        actorUserId: order.userId,
        trace: { ...this.paymentTrace({ requestId: 'payment-status' }, order, transaction), errorCode },
        details: { errorMessage },
      }, manager);
    });
  }

  private assertPayable(order: Order, now: Date, minWindowMs: number): void {
    if (order.status === OrderStatus.PAID || order.paymentStatus === OrderPaymentStatus.PAID) {
      throw new ConflictException({ code: 'ORDER_ALREADY_PAID', error: 'این سفارش قبلاً پرداخت شده است.' });
    }
    if ([
      OrderPaymentStatus.FINANCIAL_REVIEW,
      OrderPaymentStatus.REVERSE_PENDING,
    ].includes(order.paymentStatus)) {
      throw new ConflictException({
        code: 'PAYMENT_RESOLUTION_REQUIRED',
        error: 'وضعیت مالی سفارش هنوز تعیین تکلیف نشده است.',
      });
    }
    if ([OrderPaymentStatus.REVERSED, OrderPaymentStatus.REFUNDED].includes(order.paymentStatus)) {
      throw new ConflictException({
        code: 'ORDER_PAYMENT_CLOSED',
        error: 'چرخه مالی این سفارش بسته شده است.',
      });
    }
    if (order.status === OrderStatus.CANCELED) throw new ConflictException({ code: 'ORDER_CANCELED', error: 'سفارش لغوشده قابل پرداخت نیست.' });
    if (order.status === OrderStatus.EXPIRED) throw new ConflictException({ code: 'ORDER_EXPIRED', error: 'مهلت پرداخت این سفارش پایان یافته است.' });
    if (order.status !== OrderStatus.PENDING_PAYMENT) throw new ConflictException({ code: 'ORDER_NOT_PAYABLE', error: 'این سفارش قابل پرداخت نیست.' });
    if (order.inventoryReservationStatus !== InventoryReservationStatus.RESERVED || !order.reservationExpiresAt) {
      throw new ConflictException({ code: 'RESERVATION_INVALID', error: 'رزرو موجودی سفارش معتبر نیست.' });
    }
    if (order.reservationExpiresAt.getTime() - now.getTime() < minWindowMs) {
      throw new ConflictException({ code: order.reservationExpiresAt <= now ? 'RESERVATION_EXPIRED' : 'RESERVATION_TOO_CLOSE_TO_EXPIRY', error: 'زمان کافی برای ورود امن به درگاه باقی نمانده است.' });
    }
  }

  private async assertSnapshotExists(manager: EntityManager, order: Order): Promise<void> {
    const repository = manager.getRepository(OrderItem);
    if (typeof repository.countBy !== 'function') return;
    const count = await repository.countBy({ orderId: order.id });
    if (count < 1 || !order.checkoutRequestHash || !order.amountRial) {
      throw new ConflictException({ code: 'ORDER_SNAPSHOT_MISSING', error: 'Snapshot قطعی سفارش کامل نیست.' });
    }
  }

  private hasReusableToken(attempt: PaymentTransaction, now: Date): boolean {
    return Boolean(
      attempt.gatewayToken &&
      attempt.redirectUrl &&
      [PaymentAttemptStatus.TOKEN_READY, PaymentAttemptStatus.REDIRECTED].includes(attempt.status) &&
      (!attempt.tokenExpiresAt || attempt.tokenExpiresAt > now),
    );
  }

  private tokenResolutionDeadline(order: Order, requestedAt: Date): Date {
    const configured = new Date(requestedAt.getTime() + DEFAULT_TOKEN_RESOLUTION_WINDOW_MS);
    return order.reservationExpiresAt && order.reservationExpiresAt < configured
      ? order.reservationExpiresAt
      : configured;
  }

  private async mergeAndSaveGatewayResponse(transactionId: string, key: string, value: unknown): Promise<void> {
    await this.dataSource.transaction(async (manager) => {
      const transaction = await this.lockTransaction(manager, transactionId);
      transaction.gatewayResponse = this.mergeGatewayResponse(transaction.gatewayResponse, key, value);
      await manager.getRepository(PaymentTransaction).save(transaction);
    });
  }

  private mergeGatewayResponse(current: unknown, key: string, value: unknown): Record<string, unknown> {
    const base = current && typeof current === 'object' && !Array.isArray(current)
      ? current as Record<string, unknown>
      : {};
    return { ...base, [key]: value };
  }

  private setError(transaction: PaymentTransaction, code: string, message: string): void {
    transaction.errorCode = code;
    transaction.errorMessage = message;
    transaction.lastErrorCode = code;
    transaction.lastErrorMessage = message;
  }

  private async lockTransaction(manager: EntityManager, transactionId: string, withOrder = false): Promise<PaymentTransaction> {
    const transaction = await manager.getRepository(PaymentTransaction)
      .createQueryBuilder('payment')
      .where('payment.id = :transactionId', { transactionId })
      .setLock('pessimistic_write')
      .getOne();
    if (!transaction) throw new NotFoundException({ code: 'PAYMENT_TRANSACTION_NOT_FOUND', error: 'تراکنش پرداخت پیدا نشد.' });
    if (withOrder) {
      const order = await manager.getRepository(Order).findOne({ where: { id: transaction.orderId }, lock: { mode: 'pessimistic_write' } });
      if (!order) throw new NotFoundException({ code: 'ORDER_NOT_FOUND', error: 'سفارش تراکنش پیدا نشد.' });
      transaction.order = order;
    }
    return transaction;
  }

  private paymentTrace(base: RequestTrace, order: Order, transaction: PaymentTransaction): RequestTrace {
    return {
      ...base,
      userId: order.userId,
      orderId: order.id,
      orderNumber: order.orderNumber,
      paymentTransactionId: transaction.id,
      provider: transaction.provider,
      attemptNumber: transaction.attemptNumber,
      status: transaction.status,
    };
  }

  private requireIntents(): PaymentIntentService {
    if (!this.intents) throw new Error('PaymentIntentService is required.');
    return this.intents;
  }
}
