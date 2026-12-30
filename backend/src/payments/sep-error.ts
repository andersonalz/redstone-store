import { SepClientError } from './providers/sep/sep.types';

export interface NormalizedSepError {
  code: string;
  message: string;
  providerResponse: unknown;
  transient: boolean;
}

export function normalizeSepError(error: unknown, fallbackCode: string): NormalizedSepError {
  const normalized = error instanceof SepClientError
    ? error
    : new SepClientError(fallbackCode, 'ارتباط با SEP انجام نشد.');
  return {
    code: normalized.code,
    message: normalized.message,
    providerResponse: normalized.providerResponse,
    transient: isTransientSepErrorCode(normalized.code),
  };
}

export function isTransientSepErrorCode(code: string): boolean {
  return /(?:TIMEOUT|NETWORK_ERROR|HTTP_429|HTTP_5\d\d|INVALID_RESPONSE|UNAVAILABLE|ECONN|DNS)/i.test(code);
}
