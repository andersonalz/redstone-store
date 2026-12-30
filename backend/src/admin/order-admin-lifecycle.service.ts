import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DataSource } from 'typeorm';
import { AuditService } from '../audit/audit.service';
import type { RequestTrace } from '../common/logging/request-context';
import { OrderStatus } from '../common/enums/order-status.enum';
import { Order } from '../entities/entities';
import { OrderLifecycleService } from '../orders/order-lifecycle.service';
import {
  AdminOrderTransitionResultDto,
} from './dto/admin-overview.dto';
import { UpdateOrderStatusDto } from './dto/update-order-status.dto';

export const ADMIN_ORDER_TRANSITIONS: Readonly<
  Record<OrderStatus, readonly OrderStatus[]>
> = {
  [OrderStatus.PENDING_PAYMENT]: [
    OrderStatus.CANCELED,
    OrderStatus.EXPIRED,
  ],
  [OrderStatus.PAYMENT_RESOLUTION_REQUIRED]: [],
  [OrderStatus.PAID]: [
    OrderStatus.PROCESSING,
  ],
  [OrderStatus.PROCESSING]: [
    OrderStatus.SHIPPED,
  ],
  [OrderStatus.SHIPPED]: [
    OrderStatus.DELIVERED,
  ],
  [OrderStatus.REFUND_PENDING]: [],
  [OrderStatus.DELIVERED]: [],
  [OrderStatus.CANCELED]: [],
  [OrderStatus.EXPIRED]: [],
  [OrderStatus.REFUNDED]: [],
};

@Injectable()
export class OrderAdminLifecycleService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly orderLifecycle: OrderLifecycleService,
    private readonly audit: AuditService,
  ) {}

  async transition(
    orderId: string,
    input: UpdateOrderStatusDto,
    actorUserId: string,
    requestTrace: RequestTrace,
  ): Promise<AdminOrderTransitionResultDto> {
    if (input.status === OrderStatus.PAID) {
      throw new ConflictException({
        code: 'ADMIN_CANNOT_MARK_PAID',
        error: 'پرداخت‌شدن سفارش فقط از Payment Finalization مجاز است.',
      });
    }
    if (
      input.status === OrderStatus.REFUND_PENDING ||
      input.status === OrderStatus.REFUNDED
    ) {
      throw new ConflictException({
        code: 'REFUND_REQUIRES_RETURN_WORKFLOW',
        error: 'بازپرداخت فقط از State Machine مرجوعی مجاز است.',
      });
    }

    if (input.status === OrderStatus.CANCELED) {
      const order = await this.orderLifecycle.cancelPending(
        orderId,
        actorUserId,
        requestTrace,
      );
      return this.result(order, OrderStatus.PENDING_PAYMENT);
    }

    if (input.status === OrderStatus.EXPIRED) {
      const order = await this.orderLifecycle.expire(
        orderId,
        new Date(),
        actorUserId,
        requestTrace,
      );
      return this.result(order, OrderStatus.PENDING_PAYMENT);
    }

    return this.dataSource.transaction(async (manager) => {
      const repository = manager.getRepository(Order);
      const order = await repository.findOne({
        where: { id: orderId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!order) {
        throw new NotFoundException({
          code: 'NOT_FOUND',
          error: 'سفارش پیدا نشد.',
        });
      }

      const oldStatus = order.status;
      const allowed = ADMIN_ORDER_TRANSITIONS[oldStatus] ?? [];
      if (!allowed.includes(input.status)) {
        throw new ConflictException({
          code: 'INVALID_ORDER_TRANSITION',
          error: `تغییر وضعیت ${oldStatus} به ${input.status} مجاز نیست.`,
          oldStatus,
          requestedStatus: input.status,
          allowedTransitions: allowed,
        });
      }

      if (input.status === OrderStatus.SHIPPED) {
        if (!input.carrier?.trim() || !input.trackingCode?.trim() || !input.shippedAt) {
          throw new ConflictException({
            code: 'SHIPPING_DETAILS_REQUIRED',
            error: 'برای ثبت ارسال، حامل، کد رهگیری و زمان ارسال الزامی است.',
          });
        }
        const shippedAt = new Date(input.shippedAt);
        if (!Number.isFinite(shippedAt.getTime())) {
          throw new ConflictException({
            code: 'INVALID_SHIPPED_AT',
            error: 'زمان ارسال معتبر نیست.',
          });
        }
        order.carrier = input.carrier.trim();
        order.trackingCode = input.trackingCode.trim();
        order.shippedAt = shippedAt;
      }

      order.status = input.status;
      await repository.save(order);

      const trace = {
        ...requestTrace,
        userId: actorUserId,
        orderId: order.id,
        orderNumber: order.orderNumber,
      };
      await this.audit.record(
        {
          action: 'order.status_changed',
          entityType: 'order',
          entityId: order.id,
          actorUserId,
          trace,
          details: {
            oldStatus,
            newStatus: order.status,
            actorUserId,
            orderId: order.id,
            orderNumber: order.orderNumber,
            requestId: requestTrace.requestId,
          },
        },
        manager,
      );

      return this.result(order, oldStatus);
    });
  }

  private result(
    order: Order,
    oldStatus: OrderStatus,
  ): AdminOrderTransitionResultDto {
    return {
      ok: true,
      oldStatus,
      newStatus: order.status,
      orderId: order.id,
      orderNumber: order.orderNumber,
    };
  }
}
