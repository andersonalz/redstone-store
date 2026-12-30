export const PAYMENT_RETRY_DELAYS_MS = [
  60_000,
  5 * 60_000,
  15 * 60_000,
  60 * 60_000,
] as const;

export function paymentRetryAt(attemptCount: number, now = new Date()): Date {
  const index = Math.max(0, Math.min(PAYMENT_RETRY_DELAYS_MS.length - 1, attemptCount - 1));
  return new Date(now.getTime() + PAYMENT_RETRY_DELAYS_MS[index]);
}
