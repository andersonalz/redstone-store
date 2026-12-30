import type { Provider } from '@nestjs/common';
import { booleanEnvironmentValue } from '../../../config/environment';

export const ZARINPAL_CONFIG = Symbol('ZARINPAL_CONFIG');
export interface ZarinpalConfig {
  enabled: boolean;
  environment: 'sandbox' | 'production';
  merchantId: string;
  apiUrl: string;
  paymentUrl: string;
  callbackUrl: string;
  timeoutMs: number;
}

export function createZarinpalConfig(env: NodeJS.ProcessEnv = process.env): ZarinpalConfig {
  const environment = env.PAYMENT_ENVIRONMENT === 'production' ? 'production' : 'sandbox';
  const host = environment === 'production' ? 'payment.zarinpal.com' : 'sandbox.zarinpal.com';
  const merchantId = env.ZARINPAL_MERCHANT_ID?.trim() ?? '';
  const callbackBase = (env.PAYMENT_CALLBACK_BASE_URL ?? '').trim().replace(/\/+$/, '');
  const timeout = Number(env.ZARINPAL_REQUEST_TIMEOUT_MS ?? 8000);
  return {
    enabled: booleanEnvironmentValue(env.ZARINPAL_ENABLED, false) && Boolean(merchantId && callbackBase),
    environment,
    merchantId,
    apiUrl: `https://${host}/pg/v4/payment`,
    paymentUrl: `https://${host}/pg/StartPay/`,
    callbackUrl: callbackBase ? `${callbackBase}/api/payments/zarinpal/callback` : '',
    timeoutMs: Number.isInteger(timeout) && timeout >= 1000 && timeout <= 30000 ? timeout : 8000,
  };
}

export const zarinpalConfigProvider: Provider = { provide: ZARINPAL_CONFIG, useFactory: createZarinpalConfig };
