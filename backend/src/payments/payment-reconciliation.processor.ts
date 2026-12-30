import { Inject, Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy, Optional } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { DataSource } from 'typeorm';
import { OrderStatus } from '../common/enums/order-status.enum';
import { PaymentAttemptStatus } from '../common/enums/payment-attempt-status.enum';
import { Order, PaymentTransaction } from '../entities/entities';
import { OrderLifecycleService } from '../orders/order-lifecycle.service';
import { FinancialReviewService } from './financial-review.service';
import {
  hasBankEvidence,
  PaymentAttemptService,
  type PaymentCallbackSnapshot,
} from './payment-attempt.service';
import { normalizeSepCallback, normalizeZarinpalCallback, RawSepCallbackPayload } from './payment-callback';
import { ZarinpalPaymentsService } from './zarinpal-payments.service';
import { PaymentCallbackInboxService } from './payment-callback-inbox.service';
import { PaymentFinalizationService, PaymentVerificationError } from './payment-finalization.service';
import { PaymentReverseService } from './payment-reverse.service';
import { paymentRetryAt } from './payment-retry';
import { SEP_CONFIG, SepConfig } from './providers/sep/sep.config';
import { SepClient } from './providers/sep/sep.client';
import type {
  SepPaymentReceipt,
  SepReceiptResponse,
  SepTokenRequest,
  SepVerifyResponse,
} from './providers/sep/sep.types';
import { normalizeSepError } from './sep-error';

const MAX_VERIFY_ATTEMPTS = 5;
export const MAX_TOKEN_ATTEMPTS = 5;
const MAX_INBOX_ATTEMPTS = 6;

@Injectable()
export class PaymentReconciliationProcessor implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(PaymentReconciliationProcessor.name);
  private running = false;
  private stopped = false;
  private kickScheduled = false;
  private rerunRequested = false;
  private readonly launched = new Set<Promise<unknown>>();

  constructor(
    private readonly dataSource: DataSource,
    @Inject(SEP_CONFIG) private readonly config: SepConfig,
    private readonly inbox: PaymentCallbackInboxService,
    private readonly attempts: PaymentAttemptService,
    private readonly sep: SepClient,
    private readonly finalization: PaymentFinalizationService,
    private readonly reverse: PaymentReverseService,
    private readonly reviews: FinancialReviewService,
    private readonly lifecycle: OrderLifecycleService,
    @Optional() private readonly zarinpal?: ZarinpalPaymentsService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.inbox.recoverAbandoned();
    await this.dataSource.query(`
      UPDATE payment_transactions
      SET status='verify_retry_pending', next_retry_at=now(), updated_at=now(),
          last_error_code=COALESCE(last_error_code,'VERIFY_CLAIM_RECOVERED'),
          last_error_message=COALESCE(last_error_message,'Recovered abandoned Verify claim')
      WHERE status='verifying' AND (next_retry_at IS NULL OR next_retry_at <= now())
    `);
    this.kick();
  }

  kick(): void {
    if (
      this.stopped ||
      process.env.PAYMENT_RECONCILIATION_AUTOKICK_ENABLED === 'false'
    ) return;

    // Coalesce wakeups without losing one that arrives while a reconciliation
    // cycle is already running. Previously runOnce() returned immediately when
    // busy, so a callback could wait for the 30-second interval even though the
    // HTTP callback had explicitly kicked the worker.
    this.rerunRequested = true;
    if (this.running || this.kickScheduled) return;

    this.kickScheduled = true;
    setImmediate(() => {
      this.kickScheduled = false;
      if (this.stopped) return;
      const run = this.runOnce();
      this.launched.add(run);
      void run.finally(() => this.launched.delete(run));
    });
  }

  async onModuleDestroy(): Promise<void> {
    this.stopped = true;
    await Promise.allSettled([...this.launched]);
  }

  @Interval('payment-reconciliation', 30_000)
  async scheduled(): Promise<void> {
    if (process.env.PAYMENT_RECONCILIATION_ENABLED === 'false') return;
    await this.runOnce();
  }

  async runOnce(): Promise<{ callbacks: number; attempts: number; resolutions: number }> {
    if (this.stopped) return { callbacks: 0, attempts: 0, resolutions: 0 };
    if (this.running) {
      this.rerunRequested = true;
      return { callbacks: 0, attempts: 0, resolutions: 0 };
    }

    this.running = true;
    const total = { callbacks: 0, attempts: 0, resolutions: 0 };
    try {
      do {
        this.rerunRequested = false;
        const cycle = await this.runCycle();
        total.callbacks += cycle.callbacks;
        total.attempts += cycle.attempts;
        total.resolutions += cycle.resolutions;
      } while (this.rerunRequested && !this.stopped);
      return total;
    } finally {
      this.running = false;
      if (this.rerunRequested && !this.stopped) this.kick();
    }
  }

  private async runCycle(): Promise<{ callbacks: number; attempts: number; resolutions: number }> {
    // Recovery is periodic, not bootstrap-only. A claim abandoned after the
    // application started must be reclaimed without another restart.
    await this.inbox.recoverAbandoned();
    const callbackIds = await this.inbox.claimDueIds(50);
    for (const id of callbackIds) await this.safeProcess('callback', id, () => this.processInbox(id));
    const attemptIds = await this.claimDueAttempts(50);
    for (const id of attemptIds) await this.safeProcess('attempt', id, () => this.reconcileAttempt(id, false, true));
    const resolutionIds = await this.claimDuePaymentResolutions(50);
    for (const id of resolutionIds) await this.safeProcess('resolution', id, () => this.resolveOrder(id));
    return { callbacks: callbackIds.length, attempts: attemptIds.length, resolutions: resolutionIds.length };
  }

  async reconcileAttempt(
    attemptId: string,
    forceManualReview = false,
    claimOwned = false,
  ): Promise<void> {
    const attempt = await this.attempts.getById(attemptId);
    if (!attempt) return;
    if (attempt.provider === 'zarinpal') {
      if (!this.zarinpal) throw new Error('ZarinpalPaymentsService is required.');
      await this.zarinpal.reconcile(attemptId, forceManualReview, claimOwned);
      return;
    }
    if (attempt.provider !== 'sep') {
      await this.reviews.create(attemptId, 'UNKNOWN_PAYMENT_PROVIDER');
      return;
    }
    if ([PaymentAttemptStatus.REVERSE_PENDING, PaymentAttemptStatus.REVERSE_RETRY_PENDING].includes(attempt.status)) {
      await this.reverse.process(attempt.id, new Date(), claimOwned);
      return;
    }
    if (attempt.status === PaymentAttemptStatus.TOKEN_REQUESTING) {
      await this.retryToken(attempt);
      return;
    }
    if ([PaymentAttemptStatus.SUCCEEDED, PaymentAttemptStatus.REVERSED].includes(attempt.status) || (attempt.status === PaymentAttemptStatus.MANUAL_REVIEW && !forceManualReview)) return;

    // SEP v4.1 exposes a server-to-server receipt endpoint addressable by
    // Token. It is authoritative for Token, ResNum, RefNum, amount and state.
    // Browser callback fields are routing hints only.
    if (attempt.gatewayToken) {
      await this.resolveReceiptAndVerify(attempt.id, forceManualReview);
      return;
    }

    if ([PaymentAttemptStatus.TOKEN_READY, PaymentAttemptStatus.REDIRECTED].includes(attempt.status)) {
      const now = new Date();
      if (!attempt.tokenExpiresAt || attempt.tokenExpiresAt > now) return;
      await this.lifecycle.requirePaymentResolution(
        attempt.orderId,
        'sep_token_expired_without_recoverable_token',
        now,
      );
    }
  }

  private async processInbox(id: string): Promise<void> {
    const event = await this.inbox.get(id);
    if (!event) return;
    try {
      const payload = event.payload as RawSepCallbackPayload;
      if (event.provider === 'zarinpal') {
        const callback = normalizeZarinpalCallback(payload);
        const attempt = callback.token ? await this.attempts.findByGatewayToken(callback.token, 'zarinpal') : null;
        if (!attempt) {
          // Never associate an unrecognized Authority with a browser order ID.
          if (event.attemptCount >= MAX_INBOX_ATTEMPTS || !callback.token) {
            await this.attempts.recordUnknownCallback(payload, 'zarinpal');
            await this.inbox.failed(id, 'UNKNOWN_ZARINPAL_AUTHORITY');
          } else {
            await this.inbox.retry(id, 'UNKNOWN_ZARINPAL_AUTHORITY', paymentRetryAt(event.attemptCount));
          }
          return;
        }
        await this.attempts.recordCallbackFromInbox(attempt.id, payload, callback);
        await this.reconcileAttempt(attempt.id);
        await this.inbox.processed(id);
        return;
      }
      if (event.provider !== 'sep') {
        await this.inbox.failed(id, 'UNKNOWN_PAYMENT_PROVIDER');
        return;
      }
      const callback = normalizeSepCallback(payload);
      let attempt = callback.token ? await this.attempts.findByGatewayToken(callback.token) : null;
      let recoveredReceipt: SepReceiptResponse | undefined;
      if (
        !attempt &&
        callback.token &&
        callback.orderNumber &&
        this.config.terminalNumber !== null
      ) {
        try {
          const candidate = await this.sep.getTransactionReceipt({
            Token: callback.token,
            TerminalNumber: this.config.terminalNumber,
          });
          const receipt = candidate.Data;
          const identityValid =
            candidate.HasError === false &&
            receipt !== null &&
            receipt.Token === callback.token &&
            String(receipt.TerminalId) === String(this.config.terminalNumber) &&
            receipt.ResNum === callback.orderNumber;
          if (identityValid) {
            attempt = await this.attempts.adoptRecoveredToken(
              callback.orderNumber,
              callback.token,
              'server_receipt',
            );
            recoveredReceipt = candidate;
            if (attempt) await this.attempts.storeReceiptResponse(attempt.id, candidate);
          }
        } catch (error: unknown) {
          const normalized = normalizeSepError(error, 'SEP_RECEIPT_RECOVERY_FAILED');
          if (normalized.transient && event.attemptCount < MAX_INBOX_ATTEMPTS) {
            await this.inbox.retry(id, normalized.message, paymentRetryAt(event.attemptCount));
          } else {
            await this.attempts.recordUnknownCallback(payload);
            await this.inbox.failed(id, normalized.code);
          }
          return;
        }
      }
      if (!attempt) {
        await this.attempts.recordUnknownCallback(payload);
        if (event.attemptCount >= MAX_INBOX_ATTEMPTS) {
          await this.inbox.failed(id, 'UNKNOWN_GATEWAY_TOKEN');
        } else {
          await this.inbox.retry(id, 'UNKNOWN_GATEWAY_TOKEN', paymentRetryAt(event.attemptCount));
        }
        return;
      }
      const recorded = await this.attempts.recordCallbackFromInbox(attempt.id, payload, callback);
      if ([PaymentAttemptStatus.SUCCEEDED, PaymentAttemptStatus.REVERSED].includes(recorded.transaction.status)) {
        await this.inbox.processed(id);
        return;
      }

      // Never convert browser State/Status directly to a terminal financial
      // state. Query SEP's server-to-server receipt by the persisted Token.
      await this.resolveReceiptAndVerify(attempt.id, false, recoveredReceipt);
      await this.inbox.processed(id);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Callback processing failed';
      if (event.attemptCount >= MAX_INBOX_ATTEMPTS) await this.inbox.failed(id, message);
      else await this.inbox.retry(id, message, paymentRetryAt(event.attemptCount));
    }
  }

  private async resolveReceiptAndVerify(
    attemptId: string,
    forceManualReview = false,
    prefetchedReceipt?: SepReceiptResponse,
  ): Promise<void> {
    const attempt = await this.attempts.beginVerify(attemptId, forceManualReview);
    if (!attempt) return;
    if (!attempt.gatewayToken || this.config.terminalNumber === null) {
      await this.reviews.create(attemptId, 'SEP_RECEIPT_PREREQUISITE_MISSING', {
        hasToken: Boolean(attempt.gatewayToken),
        hasTerminal: this.config.terminalNumber !== null,
      });
      return;
    }

    let receiptResponse: SepReceiptResponse;
    try {
      receiptResponse = prefetchedReceipt ?? await this.sep.getTransactionReceipt({
        Token: attempt.gatewayToken,
        TerminalNumber: this.config.terminalNumber,
      });
      if (!prefetchedReceipt) {
        await this.attempts.storeReceiptResponse(attemptId, receiptResponse);
      }
    } catch (error: unknown) {
      await this.retryOrReview(attempt, error, 'SEP_RECEIPT_FAILED');
      return;
    }

    if (receiptResponse.HasError || !receiptResponse.Data) {
      const code = `SEP_RECEIPT_${String(receiptResponse.ErrorCode ?? 'INVALID')}`;
      const message = receiptResponse.ErrorMessage || 'SEP receipt was not available.';
      // Receipt business errors are not terminal financial evidence. SEP may
      // expose a newly-created Token with eventual consistency, and a rejected
      // receipt lookup does not prove that no charge exists. Retry every such
      // response and escalate only after the finite Verify budget is exhausted.
      if (attempt.verifyAttemptCount >= MAX_VERIFY_ATTEMPTS) {
        await this.reviews.create(attemptId, 'RECEIPT_RETRY_EXHAUSTED', { code, message, receiptResponse });
      } else {
        await this.attempts.scheduleVerifyRetry(
          attemptId, code, message, receiptResponse, paymentRetryAt(attempt.verifyAttemptCount),
        );
      }
      return;
    }

    const receipt = receiptResponse.Data;
    const receiptState = classifySepReceipt(receipt);
    if (receiptState === 'unknown') {
      await this.reviews.create(attemptId, 'SEP_RECEIPT_UNKNOWN_STATE', { receipt });
      return;
    }
    const bindingError = validateReceiptBinding(attempt, receipt, receiptState);
    // Token/terminal mismatches can never be bound to this merchant attempt.
    // A successful receipt with an amount/ResNum mismatch still proceeds to
    // Verify so the confirmed charge is reversed. For non-success states there
    // is no RefNum to Verify, therefore every identity mismatch is escalated
    // instead of incorrectly confirming a failed/canceled payment.
    const cannotBind = [
      'SEP_RECEIPT_TOKEN_MISMATCH',
      'SEP_RECEIPT_TERMINAL_MISMATCH',
      'SEP_RECEIPT_REFERENCE_MISSING',
    ].includes(bindingError ?? '');
    if (cannotBind || (receiptState !== 'success' && bindingError !== null)) {
      await this.reviews.create(attemptId, bindingError!, { receipt, receiptState });
      return;
    }

    if (receiptState === 'in_progress') {
      if (attempt.verifyAttemptCount >= MAX_VERIFY_ATTEMPTS) {
        await this.reviews.create(attemptId, 'RECEIPT_IN_PROGRESS_RETRY_EXHAUSTED', { receipt });
      } else {
        await this.attempts.scheduleVerifyRetry(
          attemptId,
          'SEP_RECEIPT_IN_PROGRESS',
          'تراکنش SEP هنوز تعیین وضعیت نشده است.',
          receiptResponse,
          paymentRetryAt(attempt.verifyAttemptCount),
        );
      }
      return;
    }

    if (receiptState === 'canceled') {
      await this.attempts.markCanceled(
        attemptId, 'SEP_CANCELED_CONFIRMED', 'لغو پرداخت توسط رسید Server-to-Server SEP تأیید شد.',
      );
      return;
    }
    if (receiptState === 'failed') {
      await this.attempts.markFailed(
        attemptId, 'SEP_FAILED_CONFIRMED', 'عدم انجام پرداخت توسط رسید Server-to-Server SEP تأیید شد.', receiptResponse,
      );
      return;
    }
    if (!receipt.RefNum || !receipt.ResNum) {
      await this.reviews.create(attemptId, 'SEP_RECEIPT_SUCCESS_IDENTITY_MISSING', { receipt });
      return;
    }

    const authoritativeCallback = callbackFromReceipt(receipt);
    await this.verifyClaimed(attempt, authoritativeCallback);
  }

  private async verifyClaimed(
    attempt: PaymentTransaction,
    authoritativeReceipt: PaymentCallbackSnapshot,
  ): Promise<void> {
    const attemptId = attempt.id;
    if (!authoritativeReceipt.referenceNumber || this.config.terminalNumber === null) {
      await this.reviews.create(attemptId, 'SEP_VERIFY_PREREQUISITE_MISSING', { authoritativeReceipt });
      return;
    }
    let response: SepVerifyResponse;
    try {
      response = await this.sep.verifyTransaction({
        RefNum: authoritativeReceipt.referenceNumber,
        TerminalNumber: this.config.terminalNumber,
      });
      await this.attempts.storeVerifyResponse(attemptId, response);
    } catch (error: unknown) {
      await this.retryOrReview(attempt, error, 'SEP_VERIFY_FAILED');
      return;
    }
    if (response.Success !== true || response.ResultCode !== 0 || !response.TransactionDetail) {
      // The server receipt already confirmed a successful charge. A rejected
      // Verify therefore remains financially unresolved and must be retried or
      // escalated; it must never be collapsed into a terminal failed payment.
      const code = `SEP_VERIFY_${String(response.ResultCode)}`;
      const message = response.ResultDescription || 'پرداخت موفق SEP هنوز Verify نشده است.';
      if (attempt.verifyAttemptCount >= MAX_VERIFY_ATTEMPTS) {
        await this.reviews.create(attemptId, 'VERIFY_BUSINESS_RETRY_EXHAUSTED', {
          code, message, response, authoritativeReceipt,
        });
      } else {
        await this.attempts.scheduleVerifyRetry(
          attemptId, code, message, response,
          paymentRetryAt(attempt.verifyAttemptCount),
        );
      }
      return;
    }
    try {
      const outcome = await this.finalization.finalizeVerifiedPayment(
        attemptId, authoritativeReceipt, response,
      );
      if (outcome.reverseRequired) {
        await this.reverse.request(attemptId, outcome.reason ?? 'FINALIZATION_REJECTED');
        await this.reverse.process(attemptId);
      }
    } catch (error: unknown) {
      if (error instanceof PaymentVerificationError && !error.shouldReverse) {
        await this.attempts.markFailed(attemptId, error.code, error.message, response);
        return;
      }
      const message = error instanceof Error ? error.message : 'Payment finalization failed';
      if (attempt.verifyAttemptCount >= MAX_VERIFY_ATTEMPTS) {
        await this.reviews.create(attemptId, 'FINALIZATION_RETRY_EXHAUSTED', { message });
      } else {
        await this.attempts.scheduleVerifyRetry(
          attemptId, 'PAYMENT_FINALIZATION_RETRY', message, response,
          paymentRetryAt(attempt.verifyAttemptCount),
        );
      }
    }
  }

  private async retryOrReview(
    attempt: PaymentTransaction,
    error: unknown,
    fallbackCode: string,
  ): Promise<void> {
    const normalized = normalizeSepError(error, fallbackCode);
    if (!normalized.transient) {
      await this.reviews.create(attempt.id, `${fallbackCode}_PERMANENT`, {
        code: normalized.code, message: normalized.message, providerResponse: normalized.providerResponse,
      });
      return;
    }
    if (attempt.verifyAttemptCount >= MAX_VERIFY_ATTEMPTS) {
      await this.reviews.create(attempt.id, `${fallbackCode}_RETRY_EXHAUSTED`, {
        code: normalized.code, message: normalized.message,
      });
    } else {
      await this.attempts.scheduleVerifyRetry(
        attempt.id, normalized.code, normalized.message, normalized.providerResponse,
        paymentRetryAt(attempt.verifyAttemptCount),
      );
    }
  }

  private async retryToken(attempt: PaymentTransaction): Promise<void> {
    const claimed = await this.attempts.beginTokenRetry(attempt.id, MAX_TOKEN_ATTEMPTS);
    if (!claimed) {
      const current = await this.attempts.getById(attempt.id);
      if (
        current?.status === PaymentAttemptStatus.TOKEN_REQUESTING &&
        !current.gatewayToken &&
        (current.tokenAttemptCount >= MAX_TOKEN_ATTEMPTS ||
          (current.tokenResolutionDeadline !== null && current.tokenResolutionDeadline <= new Date()))
      ) {
        const marked = await this.attempts.markTokenRetryExhaustedNoCharge(current.id);
        if (marked) {
          await this.lifecycle.expireAfterConfirmedNoCharge(
            current.orderId,
            'token_retry_exhausted_without_bank_identity',
          );
        }
      }
      return;
    }
    const request = claimed.gatewayRequest as SepTokenRequest | null;
    if (!request || request.Action !== 'Token') {
      await this.attempts.markFailed(claimed.id, 'SEP_TOKEN_REQUEST_MISSING', 'درخواست Token ذخیره‌شده معتبر نیست.');
      return;
    }
    try {
      const result = await this.sep.requestToken(request);
      const receivedAt = new Date();
      await this.attempts.markTokenReceived(
        claimed.id,
        result.token,
        result.response,
        receivedAt,
        result.paymentUrl,
        claimed.order.reservationExpiresAt && claimed.order.reservationExpiresAt < new Date(receivedAt.getTime() + 20 * 60_000)
          ? claimed.order.reservationExpiresAt
          : new Date(receivedAt.getTime() + 20 * 60_000),
      );
    } catch (error: unknown) {
      const normalized = normalizeSepError(error, 'SEP_TOKEN_REQUEST_FAILED');
      if (normalized.transient) {
        const exhausted =
          claimed.tokenAttemptCount >= MAX_TOKEN_ATTEMPTS ||
          (claimed.tokenResolutionDeadline !== null && claimed.tokenResolutionDeadline <= new Date());
        if (exhausted) {
          const marked = await this.attempts.markTokenRetryExhaustedNoCharge(claimed.id);
          if (marked) {
            await this.lifecycle.expireAfterConfirmedNoCharge(
              claimed.orderId,
              'token_retry_exhausted_without_bank_identity',
            );
          }
        } else {
          await this.attempts.markTokenRetry(
            claimed.id,
            normalized.code,
            normalized.message,
            normalized.providerResponse,
            paymentRetryAt(claimed.tokenAttemptCount),
          );
        }
      } else {
        await this.attempts.markFailed(claimed.id, normalized.code, normalized.message, normalized.providerResponse);
      }
    }
  }

  private async claimDueAttempts(limit: number): Promise<string[]> {
    return this.dataSource.transaction(async (manager) => {
      const statuses = [
        PaymentAttemptStatus.TOKEN_REQUESTING,
        PaymentAttemptStatus.TOKEN_READY,
        PaymentAttemptStatus.REDIRECTED,
        PaymentAttemptStatus.CALLBACK_RECEIVED,
        PaymentAttemptStatus.VERIFY_PENDING,
        PaymentAttemptStatus.VERIFYING,
        PaymentAttemptStatus.VERIFY_RETRY_PENDING,
        PaymentAttemptStatus.REVERSE_PENDING,
        PaymentAttemptStatus.REVERSE_RETRY_PENDING,
      ];
      const rows = await manager.getRepository(PaymentTransaction)
        .createQueryBuilder('attempt')
        .where('attempt.status IN (:...statuses)', { statuses })
        .andWhere('COALESCE(attempt.nextRetryAt, attempt.updatedAt) <= :now', { now: new Date() })
        .orderBy('COALESCE(attempt.nextRetryAt, attempt.updatedAt)', 'ASC')
        .addOrderBy('attempt.id', 'ASC')
        .setLock('pessimistic_write')
        .setOnLocked('skip_locked')
        .take(limit)
        .getMany();
      const leaseUntil = new Date(Date.now() + 5 * 60_000);
      for (const row of rows) {
        // A crashed process leaves VERIFYING with an expired lease. Change the
        // state before extending the new claim, otherwise beginVerify would keep
        // rejecting the row forever after every lease renewal.
        if (row.status === PaymentAttemptStatus.VERIFYING) {
          row.status = PaymentAttemptStatus.VERIFY_RETRY_PENDING;
          row.lastErrorCode ??= 'VERIFY_CLAIM_RECOVERED';
          row.lastErrorMessage ??= 'Recovered expired Verify lease.';
        }
        row.nextRetryAt = leaseUntil;
      }
      if (rows.length > 0) await manager.getRepository(PaymentTransaction).save(rows);
      return rows.map((row) => row.id);
    });
  }

  private async claimDuePaymentResolutions(limit: number): Promise<string[]> {
    return this.dataSource.transaction(async (manager) => {
      const rows = await manager.getRepository(Order)
        .createQueryBuilder('target')
        .where('target.status = :status', { status: OrderStatus.PAYMENT_RESOLUTION_REQUIRED })
        .andWhere('target.nextPaymentResolutionAt <= :now', { now: new Date() })
        .orderBy('target.nextPaymentResolutionAt', 'ASC')
        .addOrderBy('target.id', 'ASC')
        .setLock('pessimistic_write')
        .setOnLocked('skip_locked')
        .take(limit)
        .getMany();
      const leaseUntil = new Date(Date.now() + 5 * 60_000);
      for (const row of rows) row.nextPaymentResolutionAt = leaseUntil;
      if (rows.length > 0) await manager.getRepository(Order).save(rows);
      return rows.map((row) => row.id);
    });
  }

  private async resolveOrder(orderId: string): Promise<void> {
    const attempts = await this.attempts.getAllByOrder(orderId);
    if (attempts.length === 0) {
      await this.lifecycle.resolvePaymentResolutionAsUnpaid(orderId);
      return;
    }

    // Evaluate every Attempt. An older token/charge must not be hidden by a
    // newer failed Attempt. Reverse work has priority, then every unresolved
    // bank identity is reconciled sequentially so duplicate charges converge.
    let financialWorkFound = false;
    for (const attempt of attempts) {
      if ([PaymentAttemptStatus.REVERSE_PENDING, PaymentAttemptStatus.REVERSE_RETRY_PENDING].includes(attempt.status)) {
        financialWorkFound = true;
        await this.reverse.process(attempt.id);
      }
    }
    for (const attempt of attempts) {
      if ([
        PaymentAttemptStatus.SUCCEEDED,
        PaymentAttemptStatus.REVERSED,
        PaymentAttemptStatus.MANUAL_REVIEW,
        PaymentAttemptStatus.REVERSE_PENDING,
        PaymentAttemptStatus.REVERSE_RETRY_PENDING,
      ].includes(attempt.status)) continue;
      if (hasBankEvidence(attempt)) {
        financialWorkFound = true;
        await this.reconcileAttempt(attempt.id);
      }
    }
    if (!financialWorkFound) {
      await this.lifecycle.resolvePaymentResolutionAsUnpaid(orderId);
    }
  }

  private async safeProcess(
    kind: 'callback' | 'attempt' | 'resolution',
    id: string,
    work: () => Promise<void>,
  ): Promise<void> {
    try {
      await work();
    } catch (error: unknown) {
      this.logger.error(JSON.stringify({
        event: 'payment_reconciliation.item_failed',
        kind,
        id,
        error: error instanceof Error ? error.message : 'Unknown reconciliation error',
      }));
    }
  }
}

export type SepReceiptState = 'in_progress' | 'canceled' | 'success' | 'failed' | 'unknown';

export function classifySepReceipt(receipt: SepPaymentReceipt): SepReceiptState {
  const status = Number(receipt.Status);
  const state = typeof receipt.State === 'string'
    ? receipt.State.trim().toLowerCase()
    : '';
  if (status === 0 && state === 'inprogress') return 'in_progress';
  if (status === 1 && state === 'canceledbyuser') return 'canceled';
  if (status === 2 && state === 'ok') return 'success';
  if (status === 3 && state === 'failed') return 'failed';
  return 'unknown';
}

export function validateReceiptBinding(
  attempt: PaymentTransaction,
  receipt: SepPaymentReceipt,
  receiptState = classifySepReceipt(receipt),
): string | null {
  if (!attempt.gatewayToken || receipt.Token !== attempt.gatewayToken) return 'SEP_RECEIPT_TOKEN_MISMATCH';
  if (!attempt.terminalId || String(receipt.TerminalId) !== attempt.terminalId) return 'SEP_RECEIPT_TERMINAL_MISMATCH';
  if (!attempt.merchantOrderNumber || !receipt.ResNum || receipt.ResNum !== attempt.merchantOrderNumber) {
    return 'SEP_RECEIPT_ORDER_MISMATCH';
  }
  if (String(receipt.Amount) !== attempt.amountRial || String(receipt.AffectiveAmount) !== attempt.amountRial) {
    return 'SEP_RECEIPT_AMOUNT_MISMATCH';
  }
  if (receiptState === 'success' && !receipt.RefNum) return 'SEP_RECEIPT_REFERENCE_MISSING';
  return null;
}

export function callbackFromReceipt(receipt: SepPaymentReceipt): PaymentCallbackSnapshot {
  return {
    token: receipt.Token,
    state: receipt.State,
    status: String(receipt.Status),
    terminalId: String(receipt.TerminalId),
    amountRial: String(receipt.Amount),
    orderNumber: receipt.ResNum ?? '',
    referenceNumber: receipt.RefNum ?? '',
    rrn: receipt.Rrn === null ? '' : String(receipt.Rrn),
    traceNumber: String(receipt.TraceNo ?? ''),
  };
}
