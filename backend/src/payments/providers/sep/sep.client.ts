import { Inject, Injectable } from '@nestjs/common';
import { SEP_CONFIG, SepConfig } from './sep.config';
import {
  SepClientError,
  SepReceiptRequest,
  SepReceiptResponse,
  SepReverseResponse,
  SepTokenRequest,
  SepTokenResponse,
  SepTokenResult,
  SepVerifyRequest,
  SepVerifyResponse,
} from './sep.types';

@Injectable()
export class SepClient {
  constructor(@Inject(SEP_CONFIG) private readonly config: SepConfig) {}

  async requestToken(request: SepTokenRequest): Promise<SepTokenResult> {
    this.assertConfigured();
    const { body, headers } = await this.postJson<SepTokenResponse>(
      this.config.tokenUrl,
      request,
      'SEP_TOKEN_REQUEST',
    );
    if (
      body.status !== 1 ||
      typeof body.token !== 'string' ||
      !body.token.trim()
    ) {
      throw new SepClientError(
        `SEP_TOKEN_${String(body.errorCode ?? 'REJECTED')}`,
        body.errorDesc?.trim() || 'SEP token request was rejected.',
        body,
      );
    }
    return {
      token: body.token.trim(),
      paymentUrl: this.resolvePaymentUrl(headers.get('x-ipg-url')),
      response: body,
    };
  }

  async getTransactionReceipt(
    request: SepReceiptRequest,
  ): Promise<SepReceiptResponse> {
    this.assertConfigured();
    const { body } = await this.postJson<SepReceiptResponse>(
      this.config.receiptUrl,
      request,
      'SEP_RECEIPT',
    );
    return body;
  }

  async verifyTransaction(
    request: SepVerifyRequest,
  ): Promise<SepVerifyResponse> {
    this.assertConfigured();
    const { body } = await this.postJson<SepVerifyResponse>(
      this.config.verifyUrl,
      request,
      'SEP_VERIFY',
    );
    return body;
  }

  async reverseTransaction(
    request: SepVerifyRequest,
  ): Promise<SepReverseResponse> {
    this.assertConfigured();
    const { body } = await this.postJson<SepReverseResponse>(
      this.config.reverseUrl,
      request,
      'SEP_REVERSE',
    );
    return body;
  }

  private assertConfigured(): void {
    if (!this.config.enabled || this.config.terminalNumber === null) {
      throw new SepClientError(
        'SEP_NOT_CONFIGURED',
        'SEP terminal or callback URL is not configured.',
      );
    }
  }

  private async postJson<T>(
    url: string,
    payload: unknown,
    operation: string,
  ): Promise<{ body: T; headers: Headers }> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.config.timeoutMs);
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
        redirect: 'error',
      });
      const raw = await response.text();
      let body: unknown;
      try {
        body = raw ? JSON.parse(raw) : null;
      } catch {
        throw new SepClientError(
          `${operation}_INVALID_RESPONSE`,
          'SEP returned a non-JSON response.',
        );
      }
      if (!response.ok) {
        throw new SepClientError(
          `${operation}_HTTP_${response.status}`,
          `SEP returned HTTP ${response.status}.`,
          body,
        );
      }
      if (!body || typeof body !== 'object') {
        throw new SepClientError(
          `${operation}_INVALID_RESPONSE`,
          'SEP returned an empty response.',
        );
      }
      return { body: body as T, headers: response.headers };
    } catch (error: unknown) {
      if (error instanceof SepClientError) {
        throw error;
      }
      if (
        error instanceof DOMException &&
        error.name === 'AbortError'
      ) {
        throw new SepClientError(
          `${operation}_TIMEOUT`,
          `SEP did not respond within ${this.config.timeoutMs}ms.`,
        );
      }
      throw new SepClientError(
        `${operation}_NETWORK_ERROR`,
        'SEP network request failed.',
      );
    } finally {
      clearTimeout(timeout);
    }
  }

  private resolvePaymentUrl(headerValue: string | null): string {
    const candidate = headerValue?.trim() || this.config.paymentUrl;
    let parsed: URL;
    try {
      parsed = new URL(candidate);
    } catch {
      throw new SepClientError(
        'SEP_PAYMENT_URL_INVALID',
        'SEP returned an invalid payment URL.',
      );
    }
    const localHttp =
      parsed.protocol === 'http:' &&
      ['localhost', '127.0.0.1', '::1'].includes(parsed.hostname) &&
      this.config.environment !== 'production';
    if (
      (parsed.protocol !== 'https:' && !localHttp) ||
      (!localHttp &&
        !this.config.allowedPaymentHosts.has(parsed.hostname.toLowerCase()))
    ) {
      throw new SepClientError(
        'SEP_PAYMENT_URL_REJECTED',
        'SEP returned an untrusted payment URL.',
      );
    }
    return parsed.toString();
  }
}
