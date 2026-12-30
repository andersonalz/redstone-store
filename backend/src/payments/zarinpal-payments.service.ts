import { BadGatewayException, ConflictException, Inject, Injectable, ServiceUnavailableException } from '@nestjs/common';
import type { RequestTrace } from '../common/logging/request-context';
import { PaymentAttemptStatus } from '../common/enums/payment-attempt-status.enum';
import { PaymentAttemptService } from './payment-attempt.service';
import { PaymentFinalizationService } from './payment-finalization.service';
import { FinancialReviewService } from './financial-review.service';
import { PaymentReverseService } from './payment-reverse.service';
import { paymentRetryAt } from './payment-retry';
import type { StartPaymentResponseDto } from './dto/payment.dto';
import { ZARINPAL_CONFIG, type ZarinpalConfig } from './providers/zarinpal/zarinpal.config';
import { ZarinpalClient, ZarinpalClientError } from './providers/zarinpal/zarinpal.client';

@Injectable()
export class ZarinpalPaymentsService {
  constructor(
    @Inject(ZARINPAL_CONFIG) private readonly config: ZarinpalConfig,
    private readonly client: ZarinpalClient,
    private readonly attempts: PaymentAttemptService,
    private readonly finalization: PaymentFinalizationService,
    private readonly reviews: FinancialReviewService,
    private readonly reverse: PaymentReverseService,
  ) {}

  gatewayConfig() {
    return { id: 'zarinpal' as const, label: 'زرین‌پال', enabled: this.config.enabled, environment: this.config.environment };
  }

  async start(orderId: string, userId: string, trace: RequestTrace): Promise<StartPaymentResponseDto> {
    if (!this.config.enabled) throw new ServiceUnavailableException({ code: 'ZARINPAL_NOT_CONFIGURED', error: 'درگاه زرین‌پال فعال نیست.' });
    const created = await this.attempts.createAttempt(orderId, userId, this.config.merchantId, trace, new Date(), 90_000, 'zarinpal');
    if (created.reused) return this.redirect(created.transaction);
    const amount = Number(created.order.amountRial);
    if (!Number.isSafeInteger(amount) || amount <= 0) {
      await this.attempts.markFailed(created.transaction.id, 'ZARINPAL_REQUEST_NO_CHARGE_CONFIRMED', 'مبلغ سفارش معتبر نیست.');
      throw new ConflictException({ code: 'ORDER_AMOUNT_INVALID', error: 'مبلغ سفارش معتبر نیست.' });
    }
    const request = {
      amount, currency: 'IRR' as const,
      description: `پرداخت سفارش ${created.order.orderNumber}`,
      callback_url: this.config.callbackUrl,
      metadata: { mobile: created.order.phone, order_id: created.order.orderNumber },
    };
    await this.attempts.saveGatewayRequest(created.transaction.id, request);
    let response;
    try {
      response = await this.client.request(request);
    } catch (error) {
      // No Authority has been returned to a browser: this request cannot have
      // started a card payment. Never replay request.json automatically.
      await this.attempts.markFailed(created.transaction.id, 'ZARINPAL_REQUEST_NO_CHARGE_CONFIRMED', 'ایجاد پرداخت زرین‌پال انجام نشد؛ می‌توانید دوباره تلاش کنید.', error instanceof ZarinpalClientError ? error.providerResponse : null);
      throw new BadGatewayException({ code: 'ZARINPAL_REQUEST_FAILED', error: 'اتصال به زرین‌پال انجام نشد؛ سفارش شما محفوظ است.' });
    }
    const authority = response.data.authority!;
    const receivedAt = new Date();
    // This is the local resume window, not a claim about bank token expiry.
    const expiresAt = new Date(Math.min(created.order.reservationExpiresAt!.getTime(), receivedAt.getTime() + 20 * 60_000));
    const received = await this.attempts.markTokenReceived(created.transaction.id, authority, response, receivedAt, this.client.paymentUrl(authority), expiresAt);
    await this.attempts.markRedirected(received.id, receivedAt);
    return this.redirect(received);
  }

  redirect(attempt: { id: string; attemptNumber: number; gatewayToken: string | null; terminalId: string | null }): StartPaymentResponseDto {
    if (!this.config.enabled || !attempt.gatewayToken || attempt.terminalId !== this.config.merchantId) {
      throw new ConflictException({ code: 'PAYMENT_RETRY_REQUIRED', error: 'ادامه پرداخت با تنظیمات فعلی درگاه ممکن نیست.' });
    }
    return { paymentTransactionId: attempt.id, attemptNumber: attempt.attemptNumber, provider: 'zarinpal', redirect: { method: 'GET', url: this.client.paymentUrl(attempt.gatewayToken), fields: {} } };
  }

  async reconcile(attemptId: string, allowManualReview = false, claimOwned = false): Promise<void> {
    const observed = await this.attempts.getById(attemptId);
    if (!observed || observed.provider !== 'zarinpal') return;
    if ([PaymentAttemptStatus.REVERSE_PENDING, PaymentAttemptStatus.REVERSE_RETRY_PENDING].includes(observed.status)) {
      await this.reverse.process(attemptId, new Date(), claimOwned);
      return;
    }
    if ([PaymentAttemptStatus.SUCCEEDED, PaymentAttemptStatus.REVERSED].includes(observed.status) || (observed.status === PaymentAttemptStatus.MANUAL_REVIEW && !allowManualReview)) return;
    if (!observed.gatewayToken) {
      // A crashed request never exposed a bank URL. Honor its in-flight lease.
      if (!claimOwned && observed.nextRetryAt && observed.nextRetryAt > new Date()) return;
      await this.attempts.markFailed(attemptId, 'ZARINPAL_REQUEST_NO_CHARGE_CONFIRMED', 'پاسخ ایجاد پرداخت دریافت نشد؛ تلاش تازه مجاز است.');
      return;
    }
    if (!this.config.enabled || observed.terminalId !== this.config.merchantId) {
      await this.reviews.create(attemptId, 'ZARINPAL_MERCHANT_CONFIGURATION_CHANGED');
      return;
    }
    const attempt = await this.attempts.beginVerify(attemptId, allowManualReview);
    if (!attempt) return;
    try {
      const inquiry = await this.client.inquiry(attempt.gatewayToken!);
      await this.attempts.storeReceiptResponse(attemptId, inquiry);
      switch (inquiry.data.status) {
        case 'FAILED':
          await this.attempts.markFailed(attemptId, 'ZARINPAL_FAILED_CONFIRMED', 'عدم تکمیل پرداخت توسط زرین‌پال تأیید شد.', inquiry);
          return;
        case 'REVERSED':
          await this.reverse.markReversed(attemptId, { ResultCode: 100 }, new Date());
          return;
        case 'IN_BANK':
          if (attempt.tokenExpiresAt && attempt.tokenExpiresAt > new Date()) {
            await this.attempts.scheduleVerifyRetry(attemptId, 'ZARINPAL_IN_BANK', 'پرداخت هنوز در حال انجام است.', inquiry, attempt.tokenExpiresAt);
          } else {
            await this.retryOrReview(attemptId, attempt.verifyAttemptCount, new ZarinpalClientError('ZARINPAL_IN_BANK', 'وضعیت پرداخت هنوز قطعی نیست.', true, inquiry));
          }
          return;
        case 'PAID':
        case 'VERIFIED': break;
        default: throw new ZarinpalClientError('ZARINPAL_UNKNOWN_STATUS', 'وضعیت دریافتی از زرین‌پال شناخته‌شده نیست.', true, inquiry);
      }
      const amount = Number(attempt.amountRial);
      if (!Number.isSafeInteger(amount) || amount <= 0) throw new ZarinpalClientError('ZARINPAL_INVALID_AMOUNT', 'مبلغ ذخیره‌شده معتبر نیست.');
      // Inquiry and browser Status never finalize an order. Only Verify 100/101
      // for the persisted Authority, merchant and exact IRR amount can do so.
      const verified = await this.client.verify(attempt.gatewayToken!, amount);
      await this.attempts.storeVerifyResponse(attemptId, verified);
      const reference = verified.data.ref_id;
      if (!((typeof reference === 'string' && /^[1-9]\d*$/.test(reference)) ||
          (typeof reference === 'number' && Number.isSafeInteger(reference) && reference > 0))) {
        throw new ZarinpalClientError('ZARINPAL_REFERENCE_MISSING', 'شماره مرجع معتبر در تأیید پرداخت موجود نیست.', true, verified);
      }
      const outcome = await this.finalization.finalizeEvidence(attemptId, {
        provider: 'zarinpal', token: attempt.gatewayToken!, merchantId: this.config.merchantId,
        amountRial: attempt.amountRial, orderNumber: attempt.merchantOrderNumber!,
        referenceNumber: String(reference), rrn: '', traceNumber: '', responseCode: String(verified.data.code),
      });
      if (outcome.reverseRequired) {
        await this.reverse.request(attemptId, outcome.reason ?? 'ORDER_NOT_FINALIZABLE');
        await this.reverse.process(attemptId);
      }
    } catch (error) {
      // Once Authority exists, a rejected/ambiguous Verify is unresolved money,
      // including amount/merchant mismatches. It must never enable repayment.
      await this.retryOrReview(attemptId, attempt.verifyAttemptCount, error);
    }
  }

  private async retryOrReview(attemptId: string, count: number, error: unknown): Promise<void> {
    const normalized = error instanceof ZarinpalClientError ? error : new ZarinpalClientError('ZARINPAL_FINALIZATION_RETRY', 'ثبت نتیجه پرداخت کامل نشد.', true);
    if (!normalized.transient || count >= 5) {
      await this.reviews.create(attemptId, normalized.code, { message: normalized.message, response: normalized.providerResponse });
    } else {
      await this.attempts.scheduleVerifyRetry(attemptId, normalized.code, normalized.message, normalized.providerResponse, paymentRetryAt(count));
    }
  }
}
