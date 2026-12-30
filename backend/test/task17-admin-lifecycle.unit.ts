import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { ConflictException } from '@nestjs/common';
import type { DataSource, EntityManager } from 'typeorm';
import type { AuditService } from '../src/audit/audit.service';
import { OrderStatus } from '../src/common/enums/order-status.enum';
import { OrderPaymentStatus } from '../src/common/enums/payment-status.enum';
import { Order } from '../src/entities/entities';
import type { OrderLifecycleService } from '../src/orders/order-lifecycle.service';
import {
  ADMIN_ORDER_TRANSITIONS,
  OrderAdminLifecycleService,
} from '../src/admin/order-admin-lifecycle.service';

const root = resolve(__dirname, '..');
const read = (path: string) => readFile(resolve(root, path), 'utf8');

function order(status: OrderStatus): Order {
  return {
    id: '5e6d1dcf-2a09-4ea4-84e4-683331fbb231',
    orderNumber: 'ARV-1405-0001',
    status,
    paymentStatus: OrderPaymentStatus.PAID,
    carrier: null,
    trackingCode: null,
    shippedAt: null,
  } as Order;
}

function harness(initialStatus: OrderStatus) {
  const current = order(initialStatus);
  const auditEvents: Array<Record<string, unknown>> = [];
  const repository = {
    findOne: async () => current,
    save: async (value: Order) => value,
  };
  const manager = {
    getRepository: (entity: unknown) => {
      assert.equal(entity, Order);
      return repository;
    },
  } as unknown as EntityManager;
  const dataSource = {
    transaction: async <T>(callback: (value: EntityManager) => Promise<T>) =>
      callback(manager),
  } as DataSource;
  const lifecycle = {
    cancelPending: async () => {
      current.status = OrderStatus.CANCELED;
      current.paymentStatus = OrderPaymentStatus.CANCELED;
      return current;
    },
    expire: async () => {
      current.status = OrderStatus.EXPIRED;
      current.paymentStatus = OrderPaymentStatus.FAILED;
      return current;
    },
  } as unknown as OrderLifecycleService;
  const audit = {
    record: async (event: Record<string, unknown>) => {
      auditEvents.push(event);
    },
  } as unknown as AuditService;
  return {
    current,
    auditEvents,
    service: new OrderAdminLifecycleService(dataSource, lifecycle, audit),
  };
}

const trace = {
  requestId: 'request-task17-123',
  userId: 'db7dc0bb-609a-4df6-8a8d-6fd418c989d8',
};

test('V1 admin transition table is exact and excludes pending_payment -> paid', () => {
  assert.deepEqual(ADMIN_ORDER_TRANSITIONS[OrderStatus.PENDING_PAYMENT], [
    OrderStatus.CANCELED,
    OrderStatus.EXPIRED,
  ]);
  assert.deepEqual(ADMIN_ORDER_TRANSITIONS[OrderStatus.PAID], [
    OrderStatus.PROCESSING,
  ]);
  assert.deepEqual(ADMIN_ORDER_TRANSITIONS[OrderStatus.PROCESSING], [
    OrderStatus.SHIPPED,
  ]);
  assert.deepEqual(ADMIN_ORDER_TRANSITIONS[OrderStatus.SHIPPED], [
    OrderStatus.DELIVERED,
  ]);
  assert.deepEqual(ADMIN_ORDER_TRANSITIONS[OrderStatus.REFUND_PENDING], []);
  assert.ok(
    !ADMIN_ORDER_TRANSITIONS[OrderStatus.PENDING_PAYMENT].includes(
      OrderStatus.PAID,
    ),
  );
});

test('admin can never mark an unpaid order as paid', async () => {
  const { service } = harness(OrderStatus.PENDING_PAYMENT);
  await assert.rejects(
    service.transition(
      'order-1',
      { status: OrderStatus.PAID },
      trace.userId,
      trace,
    ),
    (error: unknown) =>
      error instanceof ConflictException &&
      JSON.stringify(error.getResponse()).includes('ADMIN_CANNOT_MARK_PAID'),
  );
});

test('invalid state jumps are rejected before save', async () => {
  const { service, current } = harness(OrderStatus.PAID);
  await assert.rejects(
    service.transition(
      current.id,
      { status: OrderStatus.DELIVERED },
      trace.userId,
      trace,
    ),
    (error: unknown) =>
      error instanceof ConflictException &&
      JSON.stringify(error.getResponse()).includes('INVALID_ORDER_TRANSITION'),
  );
  assert.equal(current.status, OrderStatus.PAID);
});

test('shipping requires carrier, trackingCode and shippedAt', async () => {
  const { service, current } = harness(OrderStatus.PROCESSING);
  await assert.rejects(
    service.transition(
      current.id,
      { status: OrderStatus.SHIPPED },
      trace.userId,
      trace,
    ),
    (error: unknown) =>
      error instanceof ConflictException &&
      JSON.stringify(error.getResponse()).includes(
        'SHIPPING_DETAILS_REQUIRED',
      ),
  );
});

test('valid shipping persists tracking and emits the complete transition audit', async () => {
  const { service, current, auditEvents } = harness(OrderStatus.PROCESSING);
  const result = await service.transition(
    current.id,
    {
      status: OrderStatus.SHIPPED,
      carrier: '  post  ',
      trackingCode: '  TRACK-123  ',
      shippedAt: '2026-07-31T08:00:00.000Z',
    },
    trace.userId,
    trace,
  );

  assert.equal(result.oldStatus, OrderStatus.PROCESSING);
  assert.equal(result.newStatus, OrderStatus.SHIPPED);
  assert.equal(current.carrier, 'post');
  assert.equal(current.trackingCode, 'TRACK-123');
  assert.equal(current.shippedAt?.toISOString(), '2026-07-31T08:00:00.000Z');
  assert.equal(auditEvents.length, 1);
  assert.deepEqual(
    (auditEvents[0].details as Record<string, unknown>),
    {
      oldStatus: OrderStatus.PROCESSING,
      newStatus: OrderStatus.SHIPPED,
      actorUserId: trace.userId,
      orderId: current.id,
      orderNumber: current.orderNumber,
      requestId: trace.requestId,
    },
  );
});

test('refund transitions are owned exclusively by the return workflow', async () => {
  const pending = harness(OrderStatus.PAID);
  await assert.rejects(
    pending.service.transition(
      pending.current.id,
      { status: OrderStatus.REFUND_PENDING },
      trace.userId,
      trace,
    ),
    (error: unknown) =>
      error instanceof ConflictException &&
      JSON.stringify(error.getResponse()).includes(
        'REFUND_REQUIRES_RETURN_WORKFLOW',
      ),
  );

  const refunded = harness(OrderStatus.REFUND_PENDING);
  await assert.rejects(
    refunded.service.transition(
      refunded.current.id,
      { status: OrderStatus.REFUNDED },
      trace.userId,
      trace,
    ),
    (error: unknown) =>
      error instanceof ConflictException &&
      JSON.stringify(error.getResponse()).includes(
        'REFUND_REQUIRES_RETURN_WORKFLOW',
      ),
  );
});

test('admin endpoints, aggregate metrics and real payment fields are wired', async () => {
  const [controller, overview] = await Promise.all([
    read('src/admin/admin.controller.ts'),
    read('src/admin/admin-overview.service.ts'),
  ]);
  assert.match(controller, /@Get\('overview'\)/);
  assert.match(controller, /@Get\('payments'\)/);
  assert.match(controller, /@Patch\('orders\/:id\/status'\)/);
  assert.doesNotMatch(controller, /this\.orders\.update/);

  for (const metric of [
    'totalOrders',
    'paidRevenueToman',
    'pendingPaymentOrders',
    'processingOrders',
    'shippedOrders',
    'failedPayments',
    'openReturns',
    'lowStockProducts',
  ]) {
    assert.match(overview, new RegExp(`\\b${metric}\\b`));
  }
  assert.match(overview, /createQueryBuilder\('orders'\)/);
  assert.match(overview, /COUNT\(\*\)/);
  assert.doesNotMatch(overview, /take:\s*40/);

  for (const field of [
    'orderNumber',
    'attemptNumber',
    'provider',
    'amountRial',
    'status',
    'referenceNumber',
    'rrn',
    'traceNumber',
    'errorCode',
    'errorMessage',
    'createdAt',
    'paidAt',
  ]) {
    assert.match(overview, new RegExp(`\\b${field}\\b`));
  }
});
