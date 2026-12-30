import { Provider } from '@nestjs/common';
import { booleanEnvironmentValue } from '../../../config/environment';

export const SEP_CONFIG = Symbol('SEP_CONFIG');

export interface SepConfig {
  enabled: boolean;
  environment: 'sandbox' | 'production';
  terminalId: string;
  terminalNumber: number | null;
  tokenUrl: string;
  paymentUrl: string;
  receiptUrl: string;
  verifyUrl: string;
  reverseUrl: string;
  callbackUrl: string;
  frontendUrl: string;
  timeoutMs: number;
  allowedPaymentHosts: ReadonlySet<string>;
}

const DEFAULT_TOKEN_URL = 'https://sep.shaparak.ir/OnlinePG/OnlinePG';
const DEFAULT_PAYMENT_URL = 'https://sep.shaparak.ir/OnlinePG/OnlinePG';
const DEFAULT_RECEIPT_URL =
  'https://sep.shaparak.ir/verifyTxnRandomSessionkey/ipg/GetTransactionReceipt';
const DEFAULT_VERIFY_URL =
  'https://sep.shaparak.ir/verifyTxnRandomSessionkey/ipg/VerifyTransaction';
const DEFAULT_REVERSE_URL =
  'https://sep.shaparak.ir/verifyTxnRandomSessionkey/ipg/ReverseTransaction';

export function createSepConfig(
  environment: NodeJS.ProcessEnv = process.env,
): SepConfig {
  const terminalId = (environment.SEP_TERMINAL_ID ?? '').trim();
  const terminalNumber = /^\d+$/.test(terminalId)
    ? Number(terminalId)
    : null;
  const callbackBase = (
    environment.PAYMENT_CALLBACK_BASE_URL ??
    environment.BACKEND_PUBLIC_URL ??
    ''
  ).replace(/\/+$/, '');
  const timeoutMs = boundedInteger(
    environment.SEP_REQUEST_TIMEOUT_MS,
    8_000,
    1_000,
    30_000,
  );
  const configuredHosts = (
    environment.SEP_ALLOWED_PAYMENT_HOSTS ??
    'sep.shaparak.ir,neo-pg.sep.ir'
  )
    .split(',')
    .map((host) => host.trim().toLowerCase())
    .filter(Boolean);

  return {
    enabled:
      booleanEnvironmentValue(
        environment.SEP_ENABLED,
        Boolean(terminalId),
      ) &&
      terminalNumber !== null &&
      Number.isSafeInteger(terminalNumber) &&
      terminalNumber > 0 &&
      Boolean(callbackBase),
    environment:
      environment.PAYMENT_ENVIRONMENT === 'production'
        ? 'production'
        : 'sandbox',
    terminalId,
    terminalNumber:
      terminalNumber !== null &&
      Number.isSafeInteger(terminalNumber) &&
      terminalNumber > 0
        ? terminalNumber
        : null,
    tokenUrl: environment.SEP_TOKEN_URL?.trim() || DEFAULT_TOKEN_URL,
    paymentUrl: environment.SEP_PAYMENT_URL?.trim() || DEFAULT_PAYMENT_URL,
    receiptUrl: environment.SEP_RECEIPT_URL?.trim() || DEFAULT_RECEIPT_URL,
    verifyUrl: environment.SEP_VERIFY_URL?.trim() || DEFAULT_VERIFY_URL,
    reverseUrl: environment.SEP_REVERSE_URL?.trim() || DEFAULT_REVERSE_URL,
    callbackUrl: callbackBase
      ? `${callbackBase}/api/payments/sep/callback`
      : '',
    frontendUrl: (
      environment.FRONTEND_URL ?? 'http://localhost:3000'
    ).replace(/\/+$/, ''),
    timeoutMs,
    allowedPaymentHosts: new Set(configuredHosts),
  };
}

export const sepConfigProvider: Provider = {
  provide: SEP_CONFIG,
  useFactory: createSepConfig,
};

function boundedInteger(
  value: string | undefined,
  fallback: number,
  minimum: number,
  maximum: number,
): number {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) &&
    parsed >= minimum &&
    parsed <= maximum
    ? parsed
    : fallback;
}
