export enum PaymentIntentStatus {
  REQUIRES_PAYMENT = 'requires_payment',
  PROCESSING = 'processing',
  SUCCEEDED = 'succeeded',
  CANCELED = 'canceled',
  EXPIRED = 'expired',
  REVERSE_PENDING = 'reverse_pending',
  REVERSED = 'reversed',
  FINANCIAL_REVIEW = 'financial_review',
  REFUNDED = 'refunded',
}
