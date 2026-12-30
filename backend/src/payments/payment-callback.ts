import type { PaymentCallbackSnapshot } from './payment-attempt.service';
import { isZarinpalAuthority } from './providers/zarinpal/zarinpal.client';

export interface RawSepCallbackPayload {
  method: string;
  query: Record<string, unknown>;
  body: Record<string, unknown>;
}

export function normalizeZarinpalCallback(payload: RawSepCallbackPayload): PaymentCallbackSnapshot {
  const authority = payload.query.Authority;
  const status = payload.query.Status;
  return {
    token: isZarinpalAuthority(authority) ? authority : '',
    status: typeof status === 'string' ? status.slice(0, 10) : '',
    state: '', terminalId: '', amountRial: '', orderNumber: '', referenceNumber: '', rrn: '', traceNumber: '',
  };
}

export function normalizeSepCallback(
  payload: RawSepCallbackPayload,
): PaymentCallbackSnapshot {
  const fields = new Map<string, string>();
  for (const source of [payload.query, payload.body]) {
    for (const [key, value] of Object.entries(source)) {
      const normalized = firstString(value);
      if (normalized !== null) fields.set(key.toLowerCase(), normalized);
    }
  }
  const read = (...names: string[]): string => {
    for (const name of names) {
      const value = fields.get(name.toLowerCase());
      if (value !== undefined) return value.trim();
    }
    return '';
  };
  return {
    token: read('Token'),
    state: read('State'),
    status: read('Status'),
    terminalId: read('TerminalId', 'MID'),
    amountRial: normalizeIntegerString(read('Amount')),
    orderNumber: read('ResNum'),
    referenceNumber: read('RefNum'),
    rrn: read('RRN', 'Rrn'),
    traceNumber: read('TraceNo'),
  };
}

export function isCanceledCallback(callback: PaymentCallbackSnapshot): boolean {
  return callback.status === '1' || callback.state.toLowerCase() === 'canceledbyuser';
}

export function isSuccessfulCallback(callback: PaymentCallbackSnapshot): boolean {
  return callback.status === '2' && callback.state.toUpperCase() === 'OK';
}

export function callbackFailureMessage(callback: PaymentCallbackSnapshot): string {
  const messages: Record<string, string> = {
    '3': 'پرداخت در SEP انجام نشد.',
    '4': 'نشست پرداخت SEP منقضی شد.',
    '5': 'پارامترهای پرداخت نزد SEP نامعتبر بود.',
    '8': 'آدرس IP پذیرنده نزد SEP معتبر نیست.',
    '10': 'توکن پرداخت نزد SEP پیدا نشد.',
    '11': 'ترمینال SEP فقط پرداخت توکنی را می‌پذیرد.',
    '12': 'شماره ترمینال نزد SEP پیدا نشد.',
    '21': 'محدودیت‌های تسهیم SEP رعایت نشده است.',
  };
  return messages[callback.status] || callback.state || 'پرداخت توسط SEP تأیید نشد.';
}

export function safeErrorCode(value: string): string {
  const normalized = value.toUpperCase().replace(/[^A-Z0-9_-]/g, '_').slice(0, 50);
  return normalized || 'FAILED';
}

function firstString(value: unknown): string | null {
  if (typeof value === 'string' || typeof value === 'number') return String(value);
  if (Array.isArray(value) && value.length > 0) return firstString(value[0]);
  return null;
}

function normalizeIntegerString(value: string): string {
  if (!/^\d+$/.test(value)) return '';
  try { return BigInt(value).toString(); } catch { return ''; }
}
