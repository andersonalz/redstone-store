export enum OrderPaymentStatus {
  PENDING = 'pending', PAID = 'paid', FAILED = 'failed', CANCELED = 'canceled',
  REVERSE_PENDING = 'reverse_pending', REVERSED = 'reversed',
  FINANCIAL_REVIEW = 'financial_review',
  REFUND_PENDING = 'refund_pending', REFUNDED = 'refunded',
}
