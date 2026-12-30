import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DataSource, EntityManager, In, QueryFailedError } from 'typeorm';
import { AuditService } from '../audit/audit.service';
import { InventoryReservationStatus } from '../common/enums/inventory-reservation-status.enum';
import { InventoryMovementType } from '../common/enums/inventory-movement-type.enum';
import { OrderStatus } from '../common/enums/order-status.enum';
import { OrderPaymentStatus } from '../common/enums/payment-status.enum';
import { PaymentIntentStatus } from '../common/enums/payment-intent-status.enum';
import { ReturnStatus } from '../common/enums/return-status.enum';
import type { RequestTrace } from '../common/logging/request-context';
import {
  Order,
  OrderItem,
  PaymentIntent,
  InventoryMovement,
  Product,
  ReturnRequest,
} from '../entities/entities';
import { ReturnRequestDto } from '../orders/dto/return-request.dto';
import {
  AdminReturnDto,
  CustomerReturnDto,
} from './dto/return-response.dto';
import { UpdateReturnStatusDto } from './dto/update-return-status.dto';

export const RETURN_TRANSITIONS: Readonly<
  Record<ReturnStatus, readonly ReturnStatus[]>
> = {
  [ReturnStatus.SUBMITTED]: [
    ReturnStatus.APPROVED,
    ReturnStatus.REJECTED,
    ReturnStatus.CANCELED,
  ],
  [ReturnStatus.APPROVED]: [ReturnStatus.RECEIVED],
  [ReturnStatus.REJECTED]: [],
  [ReturnStatus.RECEIVED]: [ReturnStatus.REFUND_PENDING],
  [ReturnStatus.REFUND_PENDING]: [
    ReturnStatus.REFUNDED,
    ReturnStatus.REFUND_FAILED,
  ],
  [ReturnStatus.REFUNDED]: [],
  [ReturnStatus.REFUND_FAILED]: [ReturnStatus.REFUND_PENDING],
  [ReturnStatus.CANCELED]: [],
};

@Injectable()
export class ReturnManagementService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly audit: AuditService,
  ) {}

  async submit(
    userId: string,
    orderNumber: string,
    input: ReturnRequestDto,
    requestTrace: RequestTrace,
  ): Promise<CustomerReturnDto> {
    return this.dataSource.transaction(async (manager) => {
      const order = await manager.getRepository(Order).findOne({
        where: { orderNumber, userId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!order) {
        throw new NotFoundException({
          code: 'NOT_FOUND',
          error: 'سفارش پیدا نشد.',
        });
      }

      const allowedOrderStatuses =
        input.kind === 'cancel'
          ? [OrderStatus.PENDING_PAYMENT, OrderStatus.PAID, OrderStatus.PROCESSING]
          : [OrderStatus.SHIPPED, OrderStatus.DELIVERED];
      if (!allowedOrderStatuses.includes(order.status)) {
        throw new ConflictException({
          code: 'RETURN_NOT_ALLOWED',
          error: 'در وضعیت فعلی امکان ثبت درخواست وجود ندارد.',
        });
      }

      const repository = manager.getRepository(ReturnRequest);
      if (await repository.existsBy({ orderId: order.id })) {
        throw new ConflictException({
          code: 'RETURN_ALREADY_EXISTS',
          error: 'برای این سفارش قبلاً درخواست ثبت شده است.',
        });
      }

      const request = await repository.save(repository.create({
        orderId: order.id,
        userId,
        kind: input.kind,
        reason: input.reason.trim(),
        status: ReturnStatus.SUBMITTED,
        adminNote: null,
        refundReference: null,
        refundAmountRial: null,
        refundRequestedAt: null,
        refundedAt: null,
        refundFailedAt: null,
        refundError: null,
        inventoryRestoredAt: null,
      }));

      await this.audit.record({
        action: 'return.submitted',
        entityType: 'return',
        entityId: request.id,
        actorUserId: userId,
        trace: {
          ...requestTrace,
          userId,
          orderId: order.id,
          orderNumber: order.orderNumber,
        },
        details: {
          returnId: request.id,
          status: request.status,
          kind: request.kind,
        },
      }, manager);

      return this.toCustomerDto(request);
    });
  }

  async listAdmin(): Promise<AdminReturnDto[]> {
    const manager = this.dataSource.manager;
    const requests = await manager.getRepository(ReturnRequest).find({
      take: 200,
      order: { createdAt: 'DESC' },
    });
    const orderIds = [...new Set(requests.map((request) => request.orderId))];
    const orders = orderIds.length
      ? await manager.getRepository(Order).find({
          select: { id: true, orderNumber: true, recipientName: true },
          where: { id: In(orderIds) },
        })
      : [];
    const orderById = new Map(orders.map((order) => [order.id, order]));
    return requests.map((request) => {
      const order = orderById.get(request.orderId);
      return this.toAdminDto(
        request,
        order?.orderNumber ?? '—',
        order?.recipientName ?? '—',
      );
    });
  }

  async findForCustomer(
    userId: string,
    orderId: string,
  ): Promise<CustomerReturnDto | null> {
    const request = await this.dataSource.manager
      .getRepository(ReturnRequest)
      .findOneBy({ userId, orderId });
    return request ? this.toCustomerDto(request) : null;
  }

  async transition(
    id: string,
    input: UpdateReturnStatusDto,
    actorUserId: string,
    requestTrace: RequestTrace,
  ): Promise<AdminReturnDto> {
    try {
      return await this.dataSource.transaction(async (manager) => {
        const repository = manager.getRepository(ReturnRequest);
        const request = await repository.findOne({
          where: { id },
          lock: { mode: 'pessimistic_write' },
        });
        if (!request) {
          throw new NotFoundException({
            code: 'NOT_FOUND',
            error: 'درخواست مرجوعی پیدا نشد.',
          });
        }
        const intent = manager.connection?.hasMetadata(PaymentIntent)
          ? await manager.getRepository(PaymentIntent).findOne({
              where: { orderId: request.orderId },
              lock: { mode: 'pessimistic_write' },
            })
          : null;
        const order = await manager.getRepository(Order).findOne({
          where: { id: request.orderId },
          lock: { mode: 'pessimistic_write' },
        });
        if (!order) {
          throw new NotFoundException({
            code: 'ORDER_NOT_FOUND',
            error: 'سفارش مرتبط پیدا نشد.',
          });
        }

        const oldStatus = request.status;
        const allowed = RETURN_TRANSITIONS[oldStatus] ?? [];
        if (!allowed.includes(input.status)) {
          throw new ConflictException({
            code: 'INVALID_RETURN_TRANSITION',
            error: `تغییر وضعیت ${oldStatus} به ${input.status} مجاز نیست.`,
            oldStatus,
            requestedStatus: input.status,
            allowedTransitions: allowed,
          });
        }

        const now = new Date();
        request.adminNote = this.clean(input.adminNote) ?? request.adminNote;

        if (input.status === ReturnStatus.RECEIVED) {
          await this.restoreInventoryOnce(
            manager,
            request,
            order,
            actorUserId,
            requestTrace,
            now,
          );
        }
        if (input.status === ReturnStatus.REFUND_PENDING) {
          this.startRefund(request, order, input, now);
        } else if (input.status === ReturnStatus.REFUNDED) {
          const reference =
            this.clean(input.refundReference) ?? request.refundReference;
          if (!reference) {
            throw new ConflictException({
              code: 'REFUND_REFERENCE_REQUIRED',
              error: 'شماره مرجع بازپرداخت الزامی است.',
            });
          }
          request.refundReference = reference;
          request.refundedAt = now;
          order.status = OrderStatus.REFUNDED;
          order.paymentStatus = OrderPaymentStatus.REFUNDED;
          if (intent) {
            intent.status = PaymentIntentStatus.REFUNDED;
            intent.lastErrorCode = null;
            intent.lastErrorMessage = null;
            await manager.getRepository(PaymentIntent).save(intent);
          }
        } else if (input.status === ReturnStatus.REFUND_FAILED) {
          request.refundFailedAt = now;
          request.refundError =
            this.clean(input.refundError) ?? 'بازپرداخت توسط درگاه ناموفق بود.';
        }

        request.status = input.status;
        await manager.getRepository(Order).save(order);
        await repository.save(request);

        const trace = {
          ...requestTrace,
          userId: actorUserId,
          orderId: order.id,
          orderNumber: order.orderNumber,
        };
        await this.audit.record({
          action: 'return.status_changed',
          entityType: 'return',
          entityId: request.id,
          actorUserId,
          trace,
          details: {
            returnId: request.id,
            oldStatus,
            newStatus: request.status,
            actorUserId,
            orderId: order.id,
            orderNumber: order.orderNumber,
            requestId: requestTrace.requestId,
            refundReference: request.refundReference,
            refundAmountRial: request.refundAmountRial,
          },
        }, manager);

        return this.toAdminDto(
          request,
          order.orderNumber,
          order.recipientName,
        );
      });
    } catch (error) {
      if (
        error instanceof QueryFailedError &&
        (error as QueryFailedError & { driverError?: { code?: string } })
          .driverError?.code === '23505'
      ) {
        throw new ConflictException({
          code: 'REFUND_REFERENCE_ALREADY_USED',
          error: 'این شماره مرجع بازپرداخت قبلاً ثبت شده است.',
        });
      }
      throw error;
    }
  }

  private startRefund(
    request: ReturnRequest,
    order: Order,
    input: UpdateReturnStatusDto,
    now: Date,
  ): void {
    if (order.paymentStatus !== OrderPaymentStatus.PAID &&
        order.paymentStatus !== OrderPaymentStatus.REFUND_PENDING) {
      throw new ConflictException({
        code: 'ORDER_NOT_PAID',
        error: 'بازپرداخت فقط برای سفارش پرداخت‌شده مجاز است.',
      });
    }
    const amount = input.refundAmountRial ?? request.refundAmountRial ?? order.amountRial;
    if (!/^[1-9]\d*$/.test(amount) || BigInt(amount) > BigInt(order.amountRial)) {
      throw new ConflictException({
        code: 'INVALID_REFUND_AMOUNT',
        error: 'مبلغ بازپرداخت باید مثبت و حداکثر برابر مبلغ سفارش باشد.',
      });
    }
    request.refundAmountRial = amount;
    request.refundRequestedAt ??= now;
    order.status = OrderStatus.REFUND_PENDING;
    order.paymentStatus = OrderPaymentStatus.REFUND_PENDING;
  }

  private async restoreInventoryOnce(
    manager: EntityManager,
    request: ReturnRequest,
    order: Order,
    actorUserId: string,
    requestTrace: RequestTrace,
    restoredAt: Date,
  ): Promise<void> {
    if (request.inventoryRestoredAt) {
      return;
    }
    if (order.inventoryReservationStatus !== InventoryReservationStatus.COMMITTED) {
      throw new ConflictException({
        code: 'RETURN_INVENTORY_NOT_COMMITTED',
        error: 'موجودی این سفارش قبلاً Commit نشده است.',
      });
    }
    const items = await manager.getRepository(OrderItem).findBy({
      orderId: order.id,
    });
    const quantities = new Map<number, number>();
    for (const item of items) {
      quantities.set(
        item.productId,
        (quantities.get(item.productId) ?? 0) + item.quantity,
      );
    }
    const productIds = [...quantities.keys()].sort((a, b) => a - b);
    const products = await manager.getRepository(Product).find({
      where: { id: In(productIds) },
      order: { id: 'ASC' },
      lock: { mode: 'pessimistic_write' },
    });
    if (products.length !== productIds.length) {
      throw new ConflictException({
        code: 'RETURN_PRODUCT_MISSING',
        error: 'یکی از محصولات سفارش برای بازگردانی موجودی پیدا نشد.',
      });
    }
    for (const product of products) {
      product.stock += quantities.get(product.id)!;
    }
    await manager.getRepository(Product).save(products);
    const movementRepository = manager.getRepository(InventoryMovement);
    await movementRepository.save(
      products.map((product) =>
        movementRepository.create({
          productId: product.id,
          orderId: order.id,
          reservationLineId: null,
          type: InventoryMovementType.RETURN,
          quantity: quantities.get(product.id)!,
          stockDelta: quantities.get(product.id)!,
          reservedDelta: 0,
          actorUserId,
          reason: `return:${request.id}`,
        }),
      ),
    );
    request.inventoryRestoredAt = restoredAt;
    await this.audit.record({
      action: 'inventory.return_restored',
      entityType: 'inventory',
      entityId: order.id,
      actorUserId,
      trace: {
        ...requestTrace,
        userId: actorUserId,
        orderId: order.id,
        orderNumber: order.orderNumber,
      },
      details: {
        returnId: request.id,
        restoredAt: restoredAt.toISOString(),
        items: [...quantities.entries()].map(([productId, quantity]) => ({
          productId,
          quantity,
        })),
      },
    }, manager);
  }

  private toCustomerDto(request: ReturnRequest): CustomerReturnDto {
    return {
      id: request.id,
      kind: request.kind,
      reason: request.reason,
      status: request.status,
      refundReference: request.refundReference,
      refundAmountRial: request.refundAmountRial,
      refundRequestedAt: request.refundRequestedAt?.toISOString() ?? null,
      refundedAt: request.refundedAt?.toISOString() ?? null,
      refundFailedAt: request.refundFailedAt?.toISOString() ?? null,
      createdAt: request.createdAt.toISOString(),
      updatedAt: request.updatedAt.toISOString(),
    };
  }

  private toAdminDto(
    request: ReturnRequest,
    orderNumber: string,
    recipientName: string,
  ): AdminReturnDto {
    return {
      ...this.toCustomerDto(request),
      orderNumber,
      recipientName,
      adminNote: request.adminNote,
      refundError: request.refundError,
      inventoryRestoredAt: request.inventoryRestoredAt?.toISOString() ?? null,
      allowedTransitions: [...RETURN_TRANSITIONS[request.status]],
    };
  }

  private clean(value: string | null | undefined): string | null {
    return value?.trim() || null;
  }
}
