export type SepPaymentOperation = 'token' | 'verify' | 'reverse';

/**
 * Stable, persisted operation identity used for audit/recovery. SEP does not
 * currently accept an idempotency header for these calls, so this key is an
 * internal invariant rather than a provider-side deduplication guarantee.
 */
export function sepPaymentOperationKey(
  attemptId: string,
  operation: SepPaymentOperation,
  attemptCount: number,
): string {
  if (!attemptId || !Number.isSafeInteger(attemptCount) || attemptCount < 1) {
    throw new Error('Invalid SEP operation key input.');
  }
  return `sep:${operation}:${attemptId}:${attemptCount}`;
}

export function paymentOperationKey(provider: string, attemptId: string, operation: SepPaymentOperation, attemptCount: number): string {
  if (!['sep', 'zarinpal'].includes(provider)) throw new Error('Unsupported payment provider.');
  return sepPaymentOperationKey(attemptId, operation, attemptCount).replace(/^sep:/, `${provider}:`);
}
