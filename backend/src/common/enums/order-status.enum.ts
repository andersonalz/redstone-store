export enum OrderStatus {
  PENDING_PAYMENT = 'pending_payment',
  PAYMENT_RESOLUTION_REQUIRED = 'payment_resolution_required',
  PAID = 'paid', PROCESSING = 'processing',
  SHIPPED = 'shipped', DELIVERED = 'delivered', CANCELED = 'canceled',
  EXPIRED = 'expired', REFUND_PENDING = 'refund_pending', REFUNDED = 'refunded',
}
