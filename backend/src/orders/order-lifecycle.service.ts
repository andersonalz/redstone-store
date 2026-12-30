import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  DataSource,
  EntityManager,
} from 'typeorm';
import { AuditService } from '../audit/audit.service';
import type { RequestTrace } from '../common/logging/request-context';
import {
  OPEN_PAYMENT_ATTEMPT_STATUSES,
  PaymentAttemptStatus,
} from '../common/enums/payment-attempt-status.enum';
import { InventoryReservationStatus } from '../common/enums/inventory-reservation-status.enum';
import { OrderPaymentStatus } from '../common/enums/payment-status.enum';
import { PaymentIntentStatus } from '../common/enums/payment-intent-status.enum';
import { OrderStatus } from '../common/enums/order-status.enum';
import { AuditLog, Order, PaymentIntent, PaymentTransaction } from '../entities/entities';
import { OutboxService } from '../outbox/outbox.service';
import { CouponReservationService } from './coupon-reservation.service';
import { InventoryReservationService } from './inventory-reservation.service';
import {
  hasBankEvidence,
  hasTerminalAttemptTokenWarning,
  isBankResolutionPending,
} from '../payments/payment-attempt.service';

const RESERVATION_EXPIRED_CODE = 'RESERVATION_EXPIRED';
const RESERVATION_EXPIRED_MESSAGE =
  'مهلت رزرو سفارش پیش از تکمیل پرداخت به پایان رسیده است.';
const PAYMENT_RESOLUTION_RETRY_MS = 5 * 60_000;
const OPEN_PAYMENT_ATTEMPT_STATUS_SET = new Set<PaymentAttemptStatus>(
  OPEN_PAYMENT_ATTEMPT_STATUSES,
);

export interface ReservationExpiryBatchResult {
  selectedCount: number;
  releasedCount: number;
  blockedByPaymentCount: number;
  failedCount: number;
  oldestPendingReservation: string | null;
  maxSelectedReached: boolean;
}

@Injectable()
export class OrderLifecycleService {
  private readonly logger = new Logger(OrderLifecycleService.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly inventory: InventoryReservationService,
    private readonly coupons: CouponReservationService,
    private readonly audit: AuditService = {
      record: async () => undefined,
    } as unknown as AuditService,
    private readonly outbox?: OutboxService,
  ) {}

  async markPaid(
    manager: EntityManager,
    orderId: string,
    paidAt = new Date(),
  ): Promise<Order> {
    return this.markPaidInTransaction(manager, orderId, paidAt);
  }

  async cancelPending(
    orderId: string,
    actorUserId: string | null = null,
    requestTrace: Partial<RequestTrace> = {},
  ): Promise<Order> {
    return this.releaseOrder(
      orderId,
      OrderStatus.CANCELED,
      actorUserId,
      requestTrace,
      null,
    );
  }

  async cancelForRecheckout(
    orderId: string,
    userId: string,
    requestTrace: Partial<RequestTrace> = {},
  ): Promise<Order> {
    try {
      const order = await this.releaseOrder(
        orderId,
        OrderStatus.CANCELED,
        userId,
        requestTrace,
        userId,
      );
      await this.audit.record({
        action: 'order.cancel_for_recheckout_requested',
        entityType: 'order',
        entityId: order.id,
        actorUserId: userId,
        trace: { ...requestTrace, orderId: order.id, orderNumber: order.orderNumber },
      });
      return order;
    } catch (error: unknown) {
      if (this.conflictCode(error) === 'PAYMENT_IN_PROGRESS') {
        await this.audit.record({
          action: 'order.cancel_for_recheckout_requested',
          entityType: 'order',
          entityId: orderId,
          actorUserId: userId,
          trace: { ...requestTrace, orderId },
        });
        await this.audit.record({
          action: 'order.cancel_for_recheckout_blocked',
          entityType: 'order',
          entityId: orderId,
          actorUserId: userId,
          trace: { ...requestTrace, orderId },
          details: { reason: 'payment_in_progress' },
        });
        await this.audit.record({
          action: 'reservation.release_blocked_by_payment',
          entityType: 'inventory',
          entityId: orderId,
          actorUserId: userId,
          trace: { ...requestTrace, orderId },
        });
      }
      throw error;
    }
  }

  async expire(
    orderId: string,
    now = new Date(),
    actorUserId: string | null = null,
    requestTrace: Partial<RequestTrace> = {},
  ): Promise<Order> {
    const result = await this.expireIfDue(
      orderId,
      now,
      true,
      actorUserId,
      requestTrace,
    );
    return result.order;
  }

  async requirePaymentResolution(
    orderId: string,
    reason: string,
    now = new Date(),
    retryDelayMs = PAYMENT_RESOLUTION_RETRY_MS,
  ): Promise<boolean> {
    return this.dataSource.transaction(async (manager) => {
      const order = await this.lockOrder(manager, orderId);
      if (order.paymentStatus === OrderPaymentStatus.PAID || order.status === OrderStatus.PAID) return false;
      if (order.inventoryReservationStatus !== InventoryReservationStatus.RESERVED) return false;
      order.status = OrderStatus.PAYMENT_RESOLUTION_REQUIRED;
      order.paymentResolutionRequiredAt ??= now;
      order.nextPaymentResolutionAt = new Date(now.getTime() + retryDelayMs);
      order.reservationReleaseBlockedAt ??= now;
      order.reservationReleaseBlockReason = reason;
      await manager.getRepository(Order).save(order);
      await this.audit.record({
        action: 'order.payment_resolution_required',
        entityType: 'order',
        entityId: order.id,
        actorUserId: order.userId,
        trace: {
          requestId: 'payment-reconciliation',
          orderId: order.id,
          orderNumber: order.orderNumber,
          userId: order.userId,
        },
        details: { reason, nextPaymentResolutionAt: order.nextPaymentResolutionAt.toISOString() },
      }, manager);
      return true;
    });
  }

  async expireAfterConfirmedNoCharge(
    orderId: string,
    reason: string,
    now = new Date(),
  ): Promise<boolean> {
    return this.dataSource.transaction(async (manager) => {
      const attempts = await manager.getRepository(PaymentTransaction).find({
        where: { orderId },
        order: { attemptNumber: 'ASC' },
        lock: { mode: 'pessimistic_write' },
      });
      const intent = await this.lockIntentForOrder(manager, orderId);
      const order = await this.lockOrder(manager, orderId);
      if (order.paymentStatus === OrderPaymentStatus.PAID || order.status === OrderStatus.PAID) return false;
      const bankEvidence = attempts.some(hasBankEvidence);
      if (bankEvidence) {
        order.status = OrderStatus.PAYMENT_RESOLUTION_REQUIRED;
        order.paymentResolutionRequiredAt ??= now;
        order.nextPaymentResolutionAt = new Date(now.getTime() + PAYMENT_RESOLUTION_RETRY_MS);
        order.reservationReleaseBlockedAt ??= now;
        order.reservationReleaseBlockReason = reason;
        await manager.getRepository(Order).save(order);
        return false;
      }
      await this.releaseLockedOrder(
        manager,
        order,
        OrderStatus.EXPIRED,
        null,
        now,
        attempts.filter(isBankResolutionPending),
        { requestId: 'payment-token-resolution-exhausted', orderId: order.id },
        intent,
      );
      return true;
    });
  }

  async resolvePaymentResolutionAsUnpaid(
    orderId: string,
    now = new Date(),
  ): Promise<boolean> {
    return this.dataSource.transaction(async (manager) => {
      const attempts = await manager.getRepository(PaymentTransaction).find({
        where: { orderId }, order: { id: 'ASC' }, lock: { mode: 'pessimistic_write' },
      });
      const intent = await this.lockIntentForOrder(manager, orderId);
      const order = await this.lockOrder(manager, orderId);
      if (order.status !== OrderStatus.PAYMENT_RESOLUTION_REQUIRED) return false;
      if (order.nextPaymentResolutionAt && order.nextPaymentResolutionAt > now) return false;
      if (attempts.some(hasBankEvidence)) return false;
      await this.releaseLockedOrder(
        manager,
        order,
        OrderStatus.EXPIRED,
        null,
        now,
        attempts.filter(isBankResolutionPending),
        { requestId: 'payment-resolution-unpaid', orderId: order.id },
        intent,
      );
      return true;
    });
  }

  async settleAfterSuccessfulReverse(
    manager: EntityManager,
    order: Order,
    intent: PaymentIntent,
    attempts: PaymentTransaction[],
    now = new Date(),
  ): Promise<boolean> {
    // A duplicate charge for an already-paid Order is reversed without
    // changing the committed Order. For an unpaid Order, release the held
    // Inventory/Coupon only after every bank identity has reached either a
    // confirmed no-charge state or REVERSED.
    if (
      order.status === OrderStatus.PAID ||
      order.paymentStatus === OrderPaymentStatus.PAID ||
      intent.status === PaymentIntentStatus.SUCCEEDED
    ) return false;

    const unresolvedBankIdentity = attempts.some((attempt) =>
      attempt.status !== PaymentAttemptStatus.REVERSED && hasBankEvidence(attempt),
    );
    if (unresolvedBankIdentity) {
      const hasManualReview = attempts.some((attempt) =>
        attempt.status === PaymentAttemptStatus.MANUAL_REVIEW,
      );
      const hasReverseWork = attempts.some((attempt) => [
        PaymentAttemptStatus.REVERSE_PENDING,
        PaymentAttemptStatus.REVERSE_RETRY_PENDING,
      ].includes(attempt.status));
      intent.status = hasManualReview
        ? PaymentIntentStatus.FINANCIAL_REVIEW
        : hasReverseWork
          ? PaymentIntentStatus.REVERSE_PENDING
          : PaymentIntentStatus.PROCESSING;
      await manager.getRepository(PaymentIntent).save(intent);
      order.status = OrderStatus.PAYMENT_RESOLUTION_REQUIRED;
      order.paymentStatus = hasManualReview
        ? OrderPaymentStatus.FINANCIAL_REVIEW
        : hasReverseWork
          ? OrderPaymentStatus.REVERSE_PENDING
          : OrderPaymentStatus.PENDING;
      order.paymentResolutionRequiredAt ??= now;
      order.nextPaymentResolutionAt = new Date(now.getTime() + PAYMENT_RESOLUTION_RETRY_MS);
      order.reservationReleaseBlockedAt ??= now;
      order.reservationReleaseBlockReason = 'another_bank_identity_is_unresolved';
      await manager.getRepository(Order).save(order);
      return false;
    }

    intent.status = PaymentIntentStatus.REVERSED;
    intent.reversedAt ??= now;
    intent.lastErrorCode = null;
    intent.lastErrorMessage = null;
    await manager.getRepository(PaymentIntent).save(intent);

    const oldStatus = order.status;
    const targetStatus = order.canceledAt ? OrderStatus.CANCELED : OrderStatus.EXPIRED;
    const inventoryReleased = order.inventoryReservationStatus === InventoryReservationStatus.RESERVED
      ? await this.inventory.release(manager, order, now)
      : false;
    const couponReleased = await this.coupons.release(manager, order.id, now);

    order.status = targetStatus;
    order.paymentStatus = OrderPaymentStatus.REVERSED;
    order.paymentResolutionRequiredAt = null;
    order.nextPaymentResolutionAt = null;
    order.reservationReleaseBlockedAt = null;
    order.reservationReleaseBlockReason = null;
    if (targetStatus === OrderStatus.EXPIRED) order.expiredAt ??= now;
    else order.canceledAt ??= now;
    await manager.getRepository(Order).save(order);

    const trace: Partial<RequestTrace> = {
      requestId: 'payment-reverse-settlement',
      userId: order.userId,
      orderId: order.id,
      orderNumber: order.orderNumber,
    };
    if (inventoryReleased) {
      await this.audit.record({
        action: 'inventory.released',
        entityType: 'inventory',
        entityId: order.id,
        actorUserId: order.userId,
        trace,
        details: { reason: 'payment_reversed' },
      }, manager);
    }
    if (couponReleased) {
      await this.audit.record({
        action: 'coupon.released',
        entityType: 'coupon',
        entityId: order.id,
        actorUserId: order.userId,
        trace,
        details: { reason: 'payment_reversed' },
      }, manager);
    }
    if (oldStatus !== targetStatus) {
      await this.audit.record({
        action: 'order.status_changed',
        entityType: 'order',
        entityId: order.id,
        actorUserId: order.userId,
        trace,
        details: {
          oldStatus,
          newStatus: targetStatus,
          reason: 'payment_reversed',
          orderId: order.id,
          orderNumber: order.orderNumber,
        },
      }, manager);
    }
    return inventoryReleased || couponReleased || oldStatus !== targetStatus;
  }

  async releaseExpiredReservations(
    now = new Date(),
    limit = 100,
  ): Promise<number> {
    return (await this.processExpiredReservationBatch(now, limit)).releasedCount;
  }

  async processExpiredReservationBatch(
    now = new Date(),
    limit = 100,
    maxSelectedPerRun = 500,
  ): Promise<ReservationExpiryBatchResult> {
    const batchSize = Math.max(1, Math.min(Math.trunc(limit), 1_000));
    const selectionLimit = Math.max(
      batchSize,
      Math.min(Math.trunc(maxSelectedPerRun), 10_000),
    );
    let selectedCount = 0;
    let releasedCount = 0;
    let blockedByPaymentCount = 0;
    let failedCount = 0;
    let cursorExpiresAt: Date | null = null;
    let cursorId: string | null = null;

    // Keyset traversal keeps advancing when an entire first page is moved to
    // payment_resolution_required. The release cap remains batchSize, while
    // blocked rows do not starve later releasable reservations.
    while (releasedCount < batchSize && selectedCount < selectionLimit) {
      const remainingSelection = selectionLimit - selectedCount;
      const pageSize = Math.min(batchSize, remainingSelection);
      const repository = this.dataSource.getRepository(Order);
      let candidates: Order[];
      if (typeof repository.createQueryBuilder !== 'function') {
        candidates = await repository.find({
          select: { id: true, reservationExpiresAt: true },
          where: { status: OrderStatus.PENDING_PAYMENT },
          order: { reservationExpiresAt: 'ASC', id: 'ASC' },
          take: pageSize,
        });
      } else {
        let query = repository.createQueryBuilder('order')
        .select(['order.id', 'order.reservationExpiresAt'])
        .where('order.status = :status', {
          status: OrderStatus.PENDING_PAYMENT,
        })
        .andWhere('order.paymentResolutionRequiredAt IS NULL')
        .andWhere('order.reservationExpiresAt <= :now', { now })
        .orderBy('order.reservationExpiresAt', 'ASC')
        .addOrderBy('order.id', 'ASC')
        .take(pageSize);
        if (cursorExpiresAt && cursorId) {
          query = query.andWhere(
            '(order.reservationExpiresAt > :cursorExpiresAt OR (order.reservationExpiresAt = :cursorExpiresAt AND order.id > :cursorId))',
            { cursorExpiresAt, cursorId },
          );
        }
        candidates = await query.getMany();
      }
      if (candidates.length === 0) break;

      for (const candidate of candidates) {
        selectedCount += 1;
        await this.audit.record({
          action: 'reservation.expiry_selected',
          entityType: 'inventory',
          entityId: candidate.id,
          trace: { requestId: 'reservation-expiry', orderId: candidate.id },
        });
        try {
          const result = await this.expireIfDue(candidate.id, now, false);
          if (result.released) releasedCount += 1;
          if (result.blocked) blockedByPaymentCount += 1;
        } catch (error: unknown) {
          failedCount += 1;
          await this.audit.record({
            action: 'reservation.expiry_failed',
            entityType: 'inventory',
            entityId: candidate.id,
            trace: { requestId: 'reservation-expiry', orderId: candidate.id },
            details: {
              error: error instanceof Error ? error.message : 'unknown',
            },
          });
          this.logger.error(
            JSON.stringify({
              event: 'reservation_expiry.order_failed',
              orderId: candidate.id,
              error:
                error instanceof Error
                  ? error.message
                  : 'Unknown reservation expiry error',
            }),
          );
        }
        if (releasedCount >= batchSize || selectedCount >= selectionLimit) break;
      }
      const last = candidates.at(-1)!;
      cursorExpiresAt = last.reservationExpiresAt;
      cursorId = last.id;
      if (candidates.length < pageSize) break;
    }

    const finalRepository = this.dataSource.getRepository(Order);
    const oldest = typeof finalRepository.createQueryBuilder === 'function'
      ? await finalRepository.createQueryBuilder('order')
          .select('MIN(order.reservationExpiresAt)', 'oldest')
          .where('order.status = :status', { status: OrderStatus.PENDING_PAYMENT })
          .andWhere('order.paymentResolutionRequiredAt IS NULL')
          .getRawOne<{ oldest: string | Date | null }>()
      : null;
    return {
      selectedCount,
      releasedCount,
      blockedByPaymentCount,
      failedCount,
      oldestPendingReservation: oldest?.oldest
        ? new Date(oldest.oldest).toISOString()
        : null,
      maxSelectedReached: selectedCount >= selectionLimit,
    };
  }

  private async markPaidInTransaction(
    manager: EntityManager,
    orderId: string,
    paidAt: Date,
  ): Promise<Order> {
    const order = await this.lockOrder(manager, orderId);
    if (order.paymentStatus === OrderPaymentStatus.PAID) {
      return order;
    }
    if (![OrderStatus.PENDING_PAYMENT, OrderStatus.PAYMENT_RESOLUTION_REQUIRED, OrderStatus.CANCELED, OrderStatus.EXPIRED].includes(order.status)) {
      throw new ConflictException({
        code: 'INVALID_ORDER_TRANSITION',
        error: 'سفارش در وضعیت قابل پرداخت نیست.',
      });
    }
    if (
      order.status !== OrderStatus.PAYMENT_RESOLUTION_REQUIRED &&
      order.reservationExpiresAt &&
      order.reservationExpiresAt <= paidAt
    ) {
      throw new ConflictException({
        code: RESERVATION_EXPIRED_CODE,
        error: 'مهلت رزرو این سفارش به پایان رسیده است.',
      });
    }

    if (order.inventoryReservationStatus !== InventoryReservationStatus.RESERVED) {
      throw new ConflictException({
        code: 'RESERVATION_NOT_FINALIZABLE',
        error: 'رزرو موجودی سفارش دیگر قابل Commit نیست.',
      });
    }
    const inventoryCommitted = await this.inventory.commit(manager, order, paidAt);
    const couponConsumed = await this.coupons.consume(manager, order.id, paidAt);
    const oldStatus = order.status;
    order.status = OrderStatus.PAID;
    order.paymentStatus = OrderPaymentStatus.PAID;
    order.paidAt = paidAt;
    order.paymentResolutionRequiredAt = null;
    order.nextPaymentResolutionAt = null;
    order.reservationReleaseBlockedAt = null;
    order.reservationReleaseBlockReason = null;
    await manager.getRepository(Order).save(order);
    const trace = {
      requestId: 'payment-finalization',
      userId: order.userId,
      orderId: order.id,
      orderNumber: order.orderNumber,
    };
    await this.audit.record(
      {
        action: 'inventory.committed',
        entityType: 'inventory',
        entityId: order.id,
        actorUserId: order.userId,
        trace,
      },
      manager,
    );
    await this.audit.record(
      {
        action: 'coupon.consumed',
        entityType: 'coupon',
        entityId: order.id,
        actorUserId: order.userId,
        trace,
      },
      manager,
    );
    await this.audit.record(
      {
        action: 'order.status_changed',
        entityType: 'order',
        entityId: order.id,
        actorUserId: order.userId,
        trace,
        details: {
          oldStatus,
          newStatus: OrderStatus.PAID,
          actorUserId: order.userId,
          orderId: order.id,
          orderNumber: order.orderNumber,
          requestId: trace.requestId,
        },
      },
      manager,
    );
    await this.outbox?.enqueue(manager, [
      ...(inventoryCommitted ? [{
        dedupeKey: `inventory.committed:${order.id}`,
        eventType: 'inventory.committed',
        aggregateType: 'order',
        aggregateId: order.id,
        payload: { orderId: order.id, orderNumber: order.orderNumber },
      }] : []),
      ...(couponConsumed ? [{
        dedupeKey: `coupon.consumed:${order.id}`,
        eventType: 'coupon.consumed',
        aggregateType: 'order',
        aggregateId: order.id,
        payload: { orderId: order.id, orderNumber: order.orderNumber, couponCode: order.couponCode },
      }] : []),
      {
        dedupeKey: `order.paid:${order.id}`,
        eventType: 'order.paid',
        aggregateType: 'order',
        aggregateId: order.id,
        payload: { orderId: order.id, orderNumber: order.orderNumber, amountRial: order.amountRial },
      },
    ], paidAt);
    return order;
  }

  private async expireIfDue(
    orderId: string,
    now: Date,
    strict: boolean,
    actorUserId: string | null = null,
    requestTrace: Partial<RequestTrace> = {},
  ): Promise<{ order: Order; released: boolean; blocked: boolean }> {
    return this.dataSource.transaction(async (manager) => {
      // Payment finalization locks PaymentTransaction before Order. Expiry uses
      // the same ordering to avoid a lock-order inversion at the reservation boundary.
      const attempts = await manager.getRepository(PaymentTransaction).find({
        where: { orderId },
        order: { id: 'ASC' },
        lock: { mode: 'pessimistic_write' },
      });
      const intent = await this.lockIntentForOrder(manager, orderId);
      const order = await this.lockOrder(manager, orderId);
      await this.recordAttemptIntegrityWarnings(manager, order, attempts);
      if (order.status === OrderStatus.EXPIRED) {
        return { order, released: false, blocked: false };
      }
      if (order.status !== OrderStatus.PENDING_PAYMENT) {
        if (!strict) {
          return { order, released: false, blocked: false };
        }
        throw new ConflictException({
          code: 'INVALID_ORDER_TRANSITION',
          error: 'فقط سفارش در انتظار پرداخت قابل منقضی‌شدن است.',
        });
      }
      if (
        !order.reservationExpiresAt ||
        order.reservationExpiresAt.getTime() > now.getTime()
      ) {
        if (!strict) {
          return { order, released: false, blocked: false };
        }
        throw new ConflictException({
          code: 'RESERVATION_NOT_EXPIRED',
          error: 'مهلت رزرو این سفارش هنوز به پایان نرسیده است.',
        });
      }

      if (attempts.some(isBankResolutionPending)) {
        await this.recordExpiryBlockedOnce(manager, order, actorUserId, requestTrace);
        return { order, released: false, blocked: true };
      }

      await this.releaseLockedOrder(
        manager,
        order,
        OrderStatus.EXPIRED,
        actorUserId,
        now,
        attempts.filter((attempt) =>
          OPEN_PAYMENT_ATTEMPT_STATUS_SET.has(attempt.status),
        ),
        requestTrace,
        intent,
      );
      return { order, released: true, blocked: false };
    });
  }

  private async releaseOrder(
    orderId: string,
    targetStatus: OrderStatus.CANCELED,
    actorUserId: string | null,
    requestTrace: Partial<RequestTrace>,
    expectedUserId: string | null,
  ): Promise<Order> {
    return this.dataSource.transaction(async (manager) => {
      const attempts = await manager.getRepository(PaymentTransaction).find({
        where: { orderId },
        order: { id: 'ASC' },
        lock: { mode: 'pessimistic_write' },
      });
      const intent = await this.lockIntentForOrder(manager, orderId);
      const order = await this.lockOrder(manager, orderId);
      await this.recordAttemptIntegrityWarnings(manager, order, attempts);
      if (expectedUserId !== null && order.userId !== expectedUserId) {
        throw new NotFoundException({
          code: 'NOT_FOUND',
          error: 'سفارش پیدا نشد.',
        });
      }
      if (order.status === targetStatus) {
        return order;
      }
      if (order.status !== OrderStatus.PENDING_PAYMENT) {
        throw new ConflictException({
          code: 'INVALID_ORDER_TRANSITION',
          error: 'فقط سفارش در انتظار پرداخت قابل آزادسازی است.',
        });
      }
      if (attempts.some(isBankResolutionPending)) {
        throw new ConflictException({
          code: 'PAYMENT_IN_PROGRESS',
          message: 'پرداخت این سفارش آغاز شده و تا تعیین وضعیت نهایی قابل لغو نیست.',
          error: 'پرداخت این سفارش آغاز شده و تا تعیین وضعیت نهایی قابل لغو نیست.',
          orderId: order.id,
          orderNumber: order.orderNumber,
        });
      }
      await this.releaseLockedOrder(
        manager,
        order,
        targetStatus,
        actorUserId,
        new Date(),
        attempts.filter((attempt) =>
          OPEN_PAYMENT_ATTEMPT_STATUS_SET.has(attempt.status),
        ),
        requestTrace,
        intent,
      );
      return order;
    });
  }

  private async releaseLockedOrder(
    manager: EntityManager,
    order: Order,
    targetStatus: OrderStatus.CANCELED | OrderStatus.EXPIRED,
    actorUserId: string | null,
    changedAt: Date,
    openAttempts: PaymentTransaction[],
    requestTrace: Partial<RequestTrace> = {},
    intent: PaymentIntent | null = null,
  ): Promise<void> {
    const inventoryReleased = await this.inventory.release(
      manager,
      order,
      changedAt,
    );
    const couponReleased = await this.coupons.release(
      manager,
      order.id,
      changedAt,
    );

    if (openAttempts.length > 0) {
      for (const attempt of openAttempts) {
        attempt.status =
          targetStatus === OrderStatus.EXPIRED
            ? PaymentAttemptStatus.EXPIRED
            : PaymentAttemptStatus.CANCELED;
        attempt.errorCode =
          targetStatus === OrderStatus.EXPIRED
            ? RESERVATION_EXPIRED_CODE
            : 'ORDER_CANCELED';
        attempt.errorMessage =
          targetStatus === OrderStatus.EXPIRED
            ? RESERVATION_EXPIRED_MESSAGE
            : 'سفارش توسط مدیر لغو شد.';
        attempt.failedAt = changedAt;
        if (targetStatus === OrderStatus.CANCELED) {
          attempt.canceledAt = changedAt;
        }
      }
      await manager.getRepository(PaymentTransaction).save(openAttempts);
    }

    if (intent && intent.status !== PaymentIntentStatus.SUCCEEDED) {
      intent.status = targetStatus === OrderStatus.EXPIRED
        ? PaymentIntentStatus.EXPIRED
        : PaymentIntentStatus.CANCELED;
      if (targetStatus === OrderStatus.EXPIRED) intent.expiredAt = changedAt;
      else intent.canceledAt = changedAt;
      await manager.getRepository(PaymentIntent).save(intent);
    }

    const oldStatus = order.status;
    order.status = targetStatus;
    order.paymentStatus =
      targetStatus === OrderStatus.EXPIRED
        ? OrderPaymentStatus.FAILED
        : OrderPaymentStatus.CANCELED;
    if (targetStatus === OrderStatus.EXPIRED) {
      order.expiredAt = changedAt;
    } else {
      order.canceledAt = changedAt;
    }
    await manager.getRepository(Order).save(order);

    const trace: Partial<RequestTrace> = {
      ...requestTrace,
      requestId:
        requestTrace.requestId ??
        (targetStatus === OrderStatus.EXPIRED
          ? 'reservation-expiry'
          : 'order-release'),
      userId: actorUserId ?? requestTrace.userId,
      orderId: order.id,
      orderNumber: order.orderNumber,
    };
    if (inventoryReleased) {
      await this.audit.record(
        {
          action: 'inventory.released',
          entityType: 'inventory',
          entityId: order.id,
          actorUserId,
          trace,
        },
        manager,
      );
    }
    if (targetStatus === OrderStatus.EXPIRED) {
      await this.audit.record(
        {
          action: 'reservation.expiry_released',
          entityType: 'inventory',
          entityId: order.id,
          actorUserId,
          trace,
        },
        manager,
      );
    }
    if (couponReleased) {
      await this.audit.record(
        {
          action: 'coupon.released',
          entityType: 'coupon',
          entityId: order.id,
          actorUserId,
          trace,
        },
        manager,
      );
    }
    for (const attempt of openAttempts) {
      await this.audit.record(
        {
          action:
            targetStatus === OrderStatus.EXPIRED
              ? 'payment.expired'
              : 'payment.canceled',
          entityType: 'payment',
          entityId: attempt.id,
          actorUserId,
          trace: {
            ...trace,
            paymentTransactionId: attempt.id,
            provider: attempt.provider,
            attemptNumber: attempt.attemptNumber,
            status: attempt.status,
            errorCode: attempt.errorCode ?? undefined,
          },
        },
        manager,
      );
    }
    await this.audit.record(
      {
        action: 'order.status_changed',
        entityType: 'order',
        entityId: order.id,
        actorUserId,
        trace,
        details: {
          oldStatus,
          newStatus: targetStatus,
          actorUserId,
          orderId: order.id,
          orderNumber: order.orderNumber,
          requestId: trace.requestId,
        },
      },
      manager,
    );
  }

  private async lockIntentForOrder(
    manager: EntityManager,
    orderId: string,
  ): Promise<PaymentIntent | null> {
    if (!manager.connection?.hasMetadata(PaymentIntent)) return null;
    return manager.getRepository(PaymentIntent).findOne({
      where: { orderId },
      lock: { mode: 'pessimistic_write' },
    });
  }

  private async lockOrder(
    manager: EntityManager,
    orderId: string,
  ): Promise<Order> {
    const order = await manager.getRepository(Order).findOne({
      where: { id: orderId },
      lock: { mode: 'pessimistic_write' },
    });
    if (!order) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        error: 'سفارش پیدا نشد.',
      });
    }
    return order;
  }

  private async recordExpiryBlockedOnce(
    manager: EntityManager,
    order: Order,
    actorUserId: string | null,
    requestTrace: Partial<RequestTrace>,
  ): Promise<void> {
    const existing = await manager.getRepository(AuditLog).findOneBy({
      action: 'order.payment_resolution_required',
      entityId: order.id,
    });
    if (existing) return;
    const now = new Date();
    order.status = OrderStatus.PAYMENT_RESOLUTION_REQUIRED;
    order.paymentResolutionRequiredAt = now;
    order.nextPaymentResolutionAt = new Date(
      now.getTime() + PAYMENT_RESOLUTION_RETRY_MS,
    );
    order.reservationReleaseBlockedAt = now;
    order.reservationReleaseBlockReason = 'bank_resolution_pending';
    await manager.getRepository(Order).save(order);
    const trace = {
      ...requestTrace,
      requestId: requestTrace.requestId ?? 'reservation-expiry',
      orderId: order.id,
      orderNumber: order.orderNumber,
      userId: order.userId,
    };
    await this.audit.record({
      action: 'reservation.release_blocked_by_payment',
      entityType: 'inventory',
      entityId: order.id,
      actorUserId,
      trace,
    }, manager);
    await this.audit.record({
      action: 'order.payment_resolution_required',
      entityType: 'order',
      entityId: order.id,
      actorUserId,
      trace,
      details: {
        reason: 'payment_in_progress_at_expiry',
        nextPaymentResolutionAt: order.nextPaymentResolutionAt.toISOString(),
      },
    }, manager);
  }

  private async recordAttemptIntegrityWarnings(
    manager: EntityManager,
    order: Order,
    attempts: PaymentTransaction[],
  ): Promise<void> {
    for (const attempt of attempts.filter(hasTerminalAttemptTokenWarning)) {
      const existing = await manager.getRepository(AuditLog).findOneBy({
        action: 'payment.terminal_attempt_has_gateway_token',
        entityId: attempt.id,
      });
      if (existing) continue;
      await this.audit.record(
        {
          action: 'payment.terminal_attempt_has_gateway_token',
          entityType: 'payment',
          entityId: attempt.id,
          actorUserId: order.userId,
          trace: {
            requestId: 'commerce-integrity',
            orderId: order.id,
            orderNumber: order.orderNumber,
            paymentTransactionId: attempt.id,
            status: attempt.status,
          },
          details: { warning: true, blocksReservationRelease: false },
        },
        manager,
      );
    }
  }

  private conflictCode(error: unknown): string | undefined {
    if (!(error instanceof ConflictException)) return undefined;
    const response = error.getResponse();
    return typeof response === 'object' && response && 'code' in response
      ? String((response as { code?: unknown }).code)
      : undefined;
  }
}
