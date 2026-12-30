import 'reflect-metadata';
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import type { DataSource, EntityManager, Repository } from 'typeorm';
import { AuditService } from '../../src/audit/audit.service';
import { InventoryReservationStatus } from '../../src/common/enums/inventory-reservation-status.enum';
import { OrderStatus } from '../../src/common/enums/order-status.enum';
import { PaymentAttemptStatus } from '../../src/common/enums/payment-attempt-status.enum';
import { OrderPaymentStatus } from '../../src/common/enums/payment-status.enum';
import { AuditLog, Order, PaymentTransaction } from '../../src/entities/entities';
import { CouponReservationService } from '../../src/orders/coupon-reservation.service';
import { InventoryReservationService } from '../../src/orders/inventory-reservation.service';
import { OrderLifecycleService } from '../../src/orders/order-lifecycle.service';
import {
  hasTerminalAttemptTokenWarning,
  isBankResolutionPending,
} from '../../src/payments/payment-attempt.service';

test('failed and canceled attempts with stale tokens are warnings, not active attempts', () => {
  for (const status of [PaymentAttemptStatus.FAILED, PaymentAttemptStatus.CANCELED, PaymentAttemptStatus.EXPIRED]) {
    const attempt = { status, gatewayToken: 'stale-token' } as PaymentTransaction;
    assert.equal(isBankResolutionPending(attempt), false);
    assert.equal(hasTerminalAttemptTokenWarning(attempt), true);
  }
});

test('redirected and verify-retry attempts block reservation release', () => {
  assert.equal(isBankResolutionPending({ status: PaymentAttemptStatus.REDIRECTED }), true);
  assert.equal(isBankResolutionPending({ status: PaymentAttemptStatus.VERIFY_RETRY_PENDING }), true);
});

test('blocked orders do not starve later releasable orders', async () => {
  const now = new Date('2026-08-01T10:00:00.000Z');
  const orders = ['a', 'b', 'c'].map((id) => ({
    id, orderNumber: `ARV-${id}`, userId: 'user-1',
    status: OrderStatus.PENDING_PAYMENT,
    paymentStatus: OrderPaymentStatus.PENDING,
    inventoryReservationStatus: InventoryReservationStatus.RESERVED,
    reservationExpiresAt: new Date(now.getTime() - 60_000),
  })) as Order[];
  const attempts = new Map<string, PaymentTransaction[]>([
    ['a', [{ id: 'pa', orderId: 'a', status: PaymentAttemptStatus.REDIRECTED } as PaymentTransaction]],
    ['b', [{ id: 'pb', orderId: 'b', status: PaymentAttemptStatus.VERIFYING } as PaymentTransaction]],
  ]);
  const orderRepository = {
    createQueryBuilder: () => {
      const builder = {
        select: () => builder, where: () => builder, andWhere: () => builder,
        orderBy: () => builder, addOrderBy: () => builder, take: () => builder,
        getMany: async () => orders.filter((order) => order.status === OrderStatus.PENDING_PAYMENT).slice(0, 1),
        getRawOne: async () => ({ oldest: null }),
      };
      return builder;
    },
    findOne: async ({ where }: { where: { id: string } }) => orders.find((order) => order.id === where.id) ?? null,
    save: async (value: Order) => value,
  } as unknown as Repository<Order>;
  const paymentRepository = {
    find: async ({ where }: { where: { orderId: string } }) => attempts.get(where.orderId) ?? [],
    save: async (value: PaymentTransaction[]) => value,
  } as unknown as Repository<PaymentTransaction>;
  const auditRepository = { findOneBy: async () => null } as unknown as Repository<AuditLog>;
  const manager = {
    getRepository: (entity: unknown) => entity === Order ? orderRepository : entity === PaymentTransaction ? paymentRepository : auditRepository,
  } as unknown as EntityManager;
  const dataSource = {
    getRepository: () => orderRepository,
    transaction: async <T>(work: (value: EntityManager) => Promise<T>) => work(manager),
  } as unknown as DataSource;
  let released = 0;
  const inventory = {
    release: async (_manager: EntityManager, order: Order) => {
      released += 1;
      order.inventoryReservationStatus = InventoryReservationStatus.RELEASED;
      return true;
    },
  } as unknown as InventoryReservationService;
  const service = new OrderLifecycleService(
    dataSource,
    inventory,
    { release: async () => true } as unknown as CouponReservationService,
    { record: async () => undefined } as unknown as AuditService,
  );

  const result = await service.processExpiredReservationBatch(now, 1);
  assert.equal(result.selectedCount, 3);
  assert.equal(result.blockedByPaymentCount, 2);
  assert.equal(result.releasedCount, 1);
  assert.equal(released, 1);
  assert.equal(orders[0].status, OrderStatus.PAYMENT_RESOLUTION_REQUIRED);
  assert.equal(orders[1].status, OrderStatus.PAYMENT_RESOLUTION_REQUIRED);
  assert.equal(orders[2].status, OrderStatus.EXPIRED);
});
