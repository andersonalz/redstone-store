import { Inject, Injectable } from '@nestjs/common';
import { ZARINPAL_CONFIG, type ZarinpalConfig } from './zarinpal.config';

export class ZarinpalClientError extends Error {
  constructor(public readonly code: string, message: string, public readonly transient = false, public readonly providerResponse: unknown = null) {
    super(message);
    this.name = 'ZarinpalClientError';
  }
}

export interface ZarinpalData {
  code: number;
  message?: string;
  authority?: string;
  ref_id?: number | string;
  status?: string;
  fee?: number;
  fee_type?: string;
  card_pan?: string;
  card_hash?: string;
}
export interface ZarinpalResponse { data: ZarinpalData; errors?: unknown }
export interface ZarinpalRequest {
  amount: number;
  currency: 'IRR';
  description: string;
  callback_url: string;
  metadata: { mobile?: string; email?: string; order_id: string };
}

export function isZarinpalAuthority(value: unknown, environment?: 'sandbox' | 'production'): value is string {
  return typeof value === 'string' && /^[AS][A-Za-z0-9]{35}$/.test(value) &&
    (environment === undefined || value[0] === (environment === 'production' ? 'A' : 'S'));
}

@Injectable()
export class ZarinpalClient {
  constructor(@Inject(ZARINPAL_CONFIG) private readonly config: ZarinpalConfig) {}

  async request(request: ZarinpalRequest): Promise<ZarinpalResponse> {
    const response = await this.post('request', request);
    if (response.data.code !== 100 || !isZarinpalAuthority(response.data.authority, this.config.environment)) {
      throw new ZarinpalClientError('ZARINPAL_INVALID_AUTHORITY', 'پاسخ ایجاد پرداخت زرین‌پال معتبر نیست.', true, response);
    }
    return response;
  }

  verify(authority: string, amount: number): Promise<ZarinpalResponse> {
    return this.post('verify', { authority, amount }, [100, 101]);
  }

  inquiry(authority: string): Promise<ZarinpalResponse> {
    return this.post('inquiry', { authority });
  }

  reverse(authority: string): Promise<ZarinpalResponse> {
    return this.post('reverse', { authority });
  }

  paymentUrl(authority: string): string {
    if (!isZarinpalAuthority(authority, this.config.environment)) throw new ZarinpalClientError('ZARINPAL_INVALID_AUTHORITY', 'شناسه پرداخت معتبر نیست.');
    return `${this.config.paymentUrl}${authority}`;
  }

  private async post(operation: string, payload: object, acceptedCodes = [100]): Promise<ZarinpalResponse> {
    if (!this.config.enabled) throw new ZarinpalClientError('ZARINPAL_NOT_CONFIGURED', 'درگاه زرین‌پال فعال نیست.');
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.config.timeoutMs);
    try {
      const response = await fetch(`${this.config.apiUrl}/${operation}.json`, {
        method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...payload, merchant_id: this.config.merchantId }),
        signal: controller.signal, redirect: 'error',
      });
      let body: unknown;
      try { body = await response.json(); } catch {
        throw new ZarinpalClientError('ZARINPAL_INVALID_RESPONSE', 'پاسخ زرین‌پال معتبر نیست.', true);
      }
      if (!response.ok && (response.status >= 500 || response.status === 429)) {
        throw new ZarinpalClientError(`ZARINPAL_HTTP_${response.status}`, 'ارتباط با زرین‌پال موقتاً در دسترس نیست.', true, body);
      }
      if (!body || typeof body !== 'object' || Array.isArray(body)) throw new ZarinpalClientError('ZARINPAL_INVALID_RESPONSE', 'پاسخ زرین‌پال معتبر نیست.', true);
      const result = body as { data?: Partial<ZarinpalData>; errors?: { code?: number; message?: string } };
      const code = result.data?.code ?? result.errors?.code;
      if (!response.ok || typeof code !== 'number' || !acceptedCodes.includes(code)) {
        throw new ZarinpalClientError(`ZARINPAL_${code ?? 'INVALID_RESPONSE'}`, result.errors?.message || result.data?.message || 'درخواست توسط زرین‌پال تأیید نشد.', code === undefined || code === -12 || code === -52, body);
      }
      return body as ZarinpalResponse;
    } catch (error) {
      if (error instanceof ZarinpalClientError) throw error;
      throw new ZarinpalClientError(controller.signal.aborted ? 'ZARINPAL_TIMEOUT' : 'ZARINPAL_NETWORK_ERROR', 'نتیجه ارتباط با زرین‌پال مشخص نیست.', true);
    } finally { clearTimeout(timeout); }
  }
}
