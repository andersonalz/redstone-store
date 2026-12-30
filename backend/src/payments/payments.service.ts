import {
  BadGatewayException,
  ConflictException,
  Inject,
  Injectable,
  ServiceUnavailableException,
  Optional,
} from '@nestjs/common';
import type { RequestTrace } from '../common/logging/request-context';
import { PaymentAttemptService } from './payment-attempt.service';
import type { RawSepCallbackPayload } from './payment-callback';
import { PaymentCallbackInboxService } from './payment-callback-inbox.service';
import { PaymentReconciliationProcessor } from './payment-reconciliation.processor';
import {
  PaymentGatewayConfigDto,
  ResumePaymentResponseDto,
  StartPaymentResponseDto,
} from './dto/payment.dto';
import { SEP_CONFIG, SepConfig } from './providers/sep/sep.config';
import { SepClient } from './providers/sep/sep.client';
import type { SepTokenRequest } from './providers/sep/sep.types';
import { normalizeSepError } from './sep-error';
import { paymentRetryAt } from './payment-retry';
import { ZarinpalPaymentsService } from './zarinpal-payments.service';

export type { RawSepCallbackPayload } from './payment-callback';
export { normalizeSepCallback } from './payment-callback';

export interface PaymentCallbackOutcome {
  orderNumber: string | null;
  state: 'paid' | 'failed' | 'canceled' | 'pending' | 'unknown';
}

@Injectable()
export class PaymentsService {
  constructor(
    @Inject(SEP_CONFIG) private readonly config: SepConfig,
    private readonly sepClient: SepClient,
    private readonly attempts: PaymentAttemptService,
    private readonly inbox: PaymentCallbackInboxService,
    private readonly reconciliation: PaymentReconciliationProcessor,
    @Optional() private readonly zarinpal?: ZarinpalPaymentsService,
  ) {}

  getGatewayConfig(): PaymentGatewayConfigDto {
    return {
      defaultGateway: this.zarinpal?.gatewayConfig().enabled && (process.env.PAYMENT_DEFAULT_GATEWAY === 'zarinpal' || !this.config.enabled) ? 'zarinpal' : this.config.enabled ? 'sep' : null,
      gateways: [{
        id: 'sep',
        label: 'درگاه پرداخت سامان',
        enabled: this.config.enabled,
        environment: this.config.environment,
      }, ...(this.zarinpal ? [this.zarinpal.gatewayConfig()] : [])],
    };
  }

  startSepPayment(orderId: string, userId: string, requestTrace: RequestTrace): Promise<StartPaymentResponseDto> {
    return this.startAttempt(orderId, userId, requestTrace);
  }

  retrySepPayment(orderId: string, userId: string, requestTrace: RequestTrace): Promise<StartPaymentResponseDto> {
    return this.startAttempt(orderId, userId, requestTrace);
  }

  async startOrderPayment(orderId: string, userId: string, trace: RequestTrace): Promise<StartPaymentResponseDto> {
    const provider = await this.attempts.orderProvider(orderId, userId);
    if (provider === 'zarinpal' && this.zarinpal) return this.zarinpal.start(orderId, userId, trace);
    if (provider === 'sep') return this.startAttempt(orderId, userId, trace);
    throw new ConflictException({ code: 'PAYMENT_PROVIDER_UNAVAILABLE', error: 'درگاه سفارش در دسترس نیست.' });
  }

  startZarinpalPayment(orderId: string, userId: string, trace: RequestTrace): Promise<StartPaymentResponseDto> {
    if (!this.zarinpal) throw new ServiceUnavailableException({ code: 'ZARINPAL_NOT_CONFIGURED', error: 'درگاه زرین‌پال فعال نیست.' });
    return this.zarinpal.start(orderId, userId, trace);
  }

  async resumeSepPayment(
    orderId: string,
    userId: string,
  ): Promise<ResumePaymentResponseDto> {
    const transaction = await this.attempts.findReusableRedirect(orderId, userId);
    if (transaction.provider === 'zarinpal' && this.zarinpal) return { ...this.zarinpal.redirect(transaction), state: 'resumed' };
    if (!transaction.gatewayToken || !transaction.redirectUrl) {
      throw new ConflictException({
        code: 'PAYMENT_RETRY_REQUIRED',
        error: 'Redirect معتبر وجود ندارد؛ از مسیر Retry استفاده کنید.',
      });
    }
    return {
      ...redirectResponse(
        transaction.id,
        transaction.attemptNumber,
        transaction.redirectUrl,
        transaction.gatewayToken,
      ),
      state: 'resumed',
    };
  }

  /** Callback request path: durable inbox write only. Verify is worker-owned. */
  async handleSepCallback(payload: RawSepCallbackPayload): Promise<PaymentCallbackOutcome> {
    const persisted = await this.inbox.ingest(payload);
    this.reconciliation.kick();
    return {
      orderNumber: persisted.orderNumber,
      state: persisted.orderNumber ? 'pending' : 'unknown',
    };
  }

  async handleZarinpalCallback(payload: RawSepCallbackPayload): Promise<PaymentCallbackOutcome> {
    const persisted = await this.inbox.ingest(payload, new Date(), 'zarinpal');
    this.reconciliation.kick();
    return { orderNumber: persisted.orderNumber, state: persisted.orderNumber ? 'pending' : 'unknown' };
  }

  buildFrontendResultUrl(orderNumber: string | null): string {
    const fallback = '/payment/result';
    let url: URL;
    try {
      url = new URL('/payment/result', `${this.config.frontendUrl}/`);
    } catch {
      return orderNumber ? `${fallback}?orderNumber=${encodeURIComponent(orderNumber)}` : fallback;
    }
    if (orderNumber) url.searchParams.set('orderNumber', orderNumber);
    return url.toString();
  }

  private async startAttempt(
    orderId: string,
    userId: string,
    requestTrace: RequestTrace,
  ): Promise<StartPaymentResponseDto> {
    if (!this.config.enabled) {
      throw new ServiceUnavailableException({ code: 'SEP_NOT_CONFIGURED', error: 'درگاه SEP در حال حاضر فعال نیست.' });
    }
    const created = await this.attempts.createAttempt(
      orderId,
      userId,
      this.config.terminalId,
      requestTrace,
    );
    if (created.reused) {
      if (!created.transaction.gatewayToken || !created.transaction.redirectUrl) {
        throw new ConflictException({ code: 'PAYMENT_ATTEMPT_IN_PROGRESS', error: 'تلاش پرداخت هنوز Redirect معتبر ندارد.' });
      }
      await this.attempts.markRedirected(created.transaction.id);
      return redirectResponse(
        created.transaction.id,
        created.transaction.attemptNumber,
        created.transaction.redirectUrl,
        created.transaction.gatewayToken,
      );
    }

    const amount = parseSafePositiveInteger(created.order.amountRial, 'ORDER_AMOUNT_INVALID');
    const expiryMinutes = tokenExpiryMinutes(created.order.reservationExpiresAt);
    const tokenRequest: SepTokenRequest = {
      Action: 'Token',
      TerminalId: this.config.terminalId,
      Amount: amount,
      ResNum: created.order.orderNumber,
      RedirectUrl: this.config.callbackUrl,
      CellNumber: normalizeSepCellNumber(created.order.phone),
      TokenExpiryInMin: expiryMinutes,
    };
    await this.attempts.saveGatewayRequest(created.transaction.id, tokenRequest);
    try {
      const token = await this.sepClient.requestToken(tokenRequest);
      const receivedAt = new Date();
      const configuredExpiry = new Date(receivedAt.getTime() + expiryMinutes * 60_000);
      const tokenExpiresAt = created.order.reservationExpiresAt && created.order.reservationExpiresAt < configuredExpiry
        ? created.order.reservationExpiresAt
        : configuredExpiry;
      const receivedAttempt = await this.attempts.markTokenReceived(
        created.transaction.id,
        token.token,
        token.response,
        receivedAt,
        token.paymentUrl,
        tokenExpiresAt,
      );
      await this.attempts.markRedirected(receivedAttempt.id, receivedAt);
      return redirectResponse(
        receivedAttempt.id,
        receivedAttempt.attemptNumber,
        token.paymentUrl,
        token.token,
      );
    } catch (error: unknown) {
      const normalized = normalizeSepError(error, 'SEP_TOKEN_REQUEST_FAILED');
      if (normalized.transient) {
        await this.attempts.markTokenRetry(
          created.transaction.id,
          normalized.code,
          normalized.message,
          normalized.providerResponse,
          paymentRetryAt(1),
        );
        this.reconciliation.kick();
        throw new ServiceUnavailableException({
          code: 'SEP_TOKEN_STATUS_UNKNOWN',
          error: 'پاسخ SEP نامشخص است؛ وضعیت همین تلاش به‌صورت خودکار بازیابی می‌شود.',
          paymentTransactionId: created.transaction.id,
        });
      }
      await this.attempts.markFailed(
        created.transaction.id,
        normalized.code,
        normalized.message,
        normalized.providerResponse,
      );
      throw new BadGatewayException({
        code: 'SEP_TOKEN_REQUEST_FAILED',
        error: 'SEP درخواست Token را به‌صورت قطعی رد کرد. روی همین سفارش دوباره تلاش کنید.',
      });
    }
  }
}

function redirectResponse(
  paymentTransactionId: string,
  attemptNumber: number,
  url: string,
  token: string,
): StartPaymentResponseDto {
  return {
    paymentTransactionId,
    attemptNumber,
    provider: 'sep',
    redirect: { method: 'POST', url, fields: { Token: token, GetMethod: '' } },
  };
}

function parseSafePositiveInteger(value: string, code: string): number {
  if (!/^\d+$/.test(value)) throw new ConflictException({ code, error: 'مبلغ سفارش معتبر نیست.' });
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) throw new ConflictException({ code, error: 'مبلغ سفارش خارج از بازه معتبر است.' });
  return parsed;
}

function normalizeSepCellNumber(value: string): string {
  const digits = value.replace(/\D/g, '');
  return digits.startsWith('0') ? digits.slice(1) : digits;
}

function tokenExpiryMinutes(expiresAt: Date | null): number {
  if (!expiresAt) return 20;
  const remaining = Math.ceil((expiresAt.getTime() - Date.now()) / 60_000);
  return Math.min(3_600, Math.max(1, remaining));
}
