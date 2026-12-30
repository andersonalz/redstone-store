import { Injectable, NotFoundException } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { PaymentIntentStatus } from '../common/enums/payment-intent-status.enum';
import { OrderPaymentStatus } from '../common/enums/payment-status.enum';
import { Order, PaymentIntent } from '../entities/entities';

@Injectable()
export class PaymentIntentService {
  async getOrCreate(
    manager: EntityManager,
    order: Order,
  ): Promise<PaymentIntent> {
    const repository = manager.getRepository(PaymentIntent);
    // The unique order_id constraint is the final invariant, while ON CONFLICT
    // makes the first-payment race deterministic instead of aborting one of the
    // checkout/start transactions with a unique-violation error.
    await repository.createQueryBuilder()
      .insert()
      .into(PaymentIntent)
      .values({
        orderId: order.id,
        provider: order.paymentProvider || 'sep',
        status: PaymentIntentStatus.REQUIRES_PAYMENT,
        amountRial: order.amountRial,
        succeededAttemptId: null,
        lastErrorCode: null,
        lastErrorMessage: null,
        succeededAt: null,
        canceledAt: null,
        expiredAt: null,
        reversedAt: null,
      })
      .orIgnore()
      .execute();
    const intent = await repository.findOne({
      where: { orderId: order.id },
      lock: { mode: 'pessimistic_write' },
    });
    if (!intent) {
      throw new NotFoundException({
        code: 'PAYMENT_INTENT_NOT_FOUND',
        error: 'Payment Intent ساخته یا بازیابی نشد.',
      });
    }
    return intent;
  }

  async lock(
    manager: EntityManager,
    intentId: string,
  ): Promise<PaymentIntent> {
    const intent = await manager.getRepository(PaymentIntent).findOne({
      where: { id: intentId },
      lock: { mode: 'pessimistic_write' },
    });
    if (!intent) {
      throw new NotFoundException({
        code: 'PAYMENT_INTENT_NOT_FOUND',
        error: 'Payment Intent پیدا نشد.',
      });
    }
    return intent;
  }

  async save(
    manager: EntityManager,
    intent: PaymentIntent,
    status: PaymentIntentStatus,
    error?: { code: string; message: string } | null,
    changedAt = new Date(),
  ): Promise<PaymentIntent> {
    intent.status = status;
    intent.lastErrorCode = error?.code ?? null;
    intent.lastErrorMessage = error?.message ?? null;
    if ([PaymentIntentStatus.REQUIRES_PAYMENT, PaymentIntentStatus.PROCESSING].includes(status)) {
      // A new/recovered Attempt reopens the aggregate. Historical terminal
      // timestamps must not describe the current Intent state.
      intent.canceledAt = null;
      intent.expiredAt = null;
      intent.reversedAt = null;
    } else if (status === PaymentIntentStatus.CANCELED) {
      intent.canceledAt ??= changedAt;
    } else if (status === PaymentIntentStatus.EXPIRED) {
      intent.expiredAt ??= changedAt;
    } else if (status === PaymentIntentStatus.REVERSED) {
      intent.reversedAt ??= changedAt;
    }
    return manager.getRepository(PaymentIntent).save(intent);
  }
}

/**
 * PaymentIntent is the authoritative aggregate state. order.paymentStatus is a
 * transactionally maintained projection used by legacy queries.
 */
export function paymentStatusFromIntent(
  intent: Pick<PaymentIntent, 'status' | 'lastErrorCode'> | null,
  projectedStatus: OrderPaymentStatus,
): OrderPaymentStatus {
  if (!intent) return projectedStatus;
  switch (intent.status) {
    case PaymentIntentStatus.REQUIRES_PAYMENT:
      return intent.lastErrorCode ? OrderPaymentStatus.FAILED : OrderPaymentStatus.PENDING;
    case PaymentIntentStatus.PROCESSING:
      return OrderPaymentStatus.PENDING;
    case PaymentIntentStatus.SUCCEEDED:
      return projectedStatus === OrderPaymentStatus.REFUND_PENDING
        ? OrderPaymentStatus.REFUND_PENDING
        : OrderPaymentStatus.PAID;
    case PaymentIntentStatus.CANCELED:
      return OrderPaymentStatus.CANCELED;
    case PaymentIntentStatus.EXPIRED:
      return OrderPaymentStatus.FAILED;
    case PaymentIntentStatus.REVERSE_PENDING:
      return OrderPaymentStatus.REVERSE_PENDING;
    case PaymentIntentStatus.REVERSED:
      return OrderPaymentStatus.REVERSED;
    case PaymentIntentStatus.FINANCIAL_REVIEW:
      return OrderPaymentStatus.FINANCIAL_REVIEW;
    case PaymentIntentStatus.REFUNDED:
      return OrderPaymentStatus.REFUNDED;
    default:
      return projectedStatus;
  }
}
