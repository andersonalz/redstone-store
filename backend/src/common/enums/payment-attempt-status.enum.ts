export enum PaymentAttemptStatus {
  CREATED = 'created',
  TOKEN_REQUESTING = 'token_requesting',
  TOKEN_READY = 'token_ready',
  REDIRECTED = 'redirected',
  CALLBACK_RECEIVED = 'callback_received',
  VERIFY_PENDING = 'verify_pending',
  VERIFYING = 'verifying',
  VERIFY_RETRY_PENDING = 'verify_retry_pending',
  SUCCEEDED = 'succeeded',
  FAILED_CONFIRMED = 'failed_confirmed',
  CANCELED_CONFIRMED = 'canceled_confirmed',
  EXPIRED = 'expired',
  REVERSE_PENDING = 'reverse_pending',
  REVERSE_RETRY_PENDING = 'reverse_retry_pending',
  REVERSED = 'reversed',
  MANUAL_REVIEW = 'manual_review',

  // Source-compatible aliases for Task 15-24 callers. Persisted values are
  // the Task 25 canonical states above.
  INITIATED = 'created',
  TOKEN_RECEIVED = 'token_ready',
  FAILED = 'failed_confirmed',
  CANCELED = 'canceled_confirmed',
}

export const OPEN_PAYMENT_ATTEMPT_STATUSES = [
  PaymentAttemptStatus.CREATED,
  PaymentAttemptStatus.TOKEN_REQUESTING,
  PaymentAttemptStatus.TOKEN_READY,
  PaymentAttemptStatus.REDIRECTED,
  PaymentAttemptStatus.CALLBACK_RECEIVED,
  PaymentAttemptStatus.VERIFY_PENDING,
  PaymentAttemptStatus.VERIFYING,
  PaymentAttemptStatus.VERIFY_RETRY_PENDING,
  PaymentAttemptStatus.REVERSE_PENDING,
  PaymentAttemptStatus.REVERSE_RETRY_PENDING,
] as const;

export const FINAL_PAYMENT_ATTEMPT_STATUSES = [
  PaymentAttemptStatus.SUCCEEDED,
  PaymentAttemptStatus.FAILED_CONFIRMED,
  PaymentAttemptStatus.CANCELED_CONFIRMED,
  PaymentAttemptStatus.EXPIRED,
  PaymentAttemptStatus.REVERSED,
  PaymentAttemptStatus.MANUAL_REVIEW,
] as const;

export const BANK_ACTIVE_PAYMENT_ATTEMPT_STATUSES = [
  PaymentAttemptStatus.TOKEN_READY,
  PaymentAttemptStatus.REDIRECTED,
  PaymentAttemptStatus.CALLBACK_RECEIVED,
  PaymentAttemptStatus.VERIFY_PENDING,
  PaymentAttemptStatus.VERIFYING,
  PaymentAttemptStatus.VERIFY_RETRY_PENDING,
  PaymentAttemptStatus.REVERSE_PENDING,
  PaymentAttemptStatus.REVERSE_RETRY_PENDING,
] as const;

export const VERIFYABLE_PAYMENT_ATTEMPT_STATUSES = [
  PaymentAttemptStatus.CALLBACK_RECEIVED,
  PaymentAttemptStatus.VERIFY_PENDING,
  PaymentAttemptStatus.VERIFYING,
  PaymentAttemptStatus.VERIFY_RETRY_PENDING,
  PaymentAttemptStatus.FAILED_CONFIRMED,
  PaymentAttemptStatus.CANCELED_CONFIRMED,
  PaymentAttemptStatus.EXPIRED,
] as const;
