import 'reflect-metadata';
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { ConflictException } from '@nestjs/common';
import type { DataSource, EntityManager } from 'typeorm';
import type { AuditService } from '../src/audit/audit.service';
import { InventoryReservationStatus } from '../src/common/enums/inventory-reservation-status.enum';
import { OrderStatus } from '../src/common/enums/order-status.enum';
import { OrderPaymentStatus } from '../src/common/enums/payment-status.enum';
import { ReturnStatus } from '../src/common/enums/return-status.enum';
import {
  InventoryMovement,
  Order,
  OrderItem,
  Product,
  ReturnRequest,
} from '../src/entities/entities';
import {
  RETURN_TRANSITIONS,
  ReturnManagementService,
} from '../src/returns/return-management.service';

const root = resolve(__dirname, '..');
const read = (path: string) => readFile(resolve(root, path), 'utf8');
const now = new Date('2026-07-31T09:00:00.000Z');
const trace = { requestId: 'task19-request-1' };

function returnRequest(status: ReturnStatus): ReturnRequest {
  return Object.assign(new ReturnRequest(), {
    id: 'ca400739-7fc3-4db7-a2e1-d28ae60f9eac',
    orderId: '01ca445a-6b12-4994-a646-d6ebf7ad847d',
    userId: '4295532d-57f1-4fe4-9732-0b3caee94239',
    kind: 'return',
    reason: 'محصول نیازمند بازگشت است',
    status,
    adminNote: null,
    refundReference: null,
    refundAmountRial: null,
    refundRequestedAt: null,
    refundedAt: null,
    refundFailedAt: null,
    refundError: null,
    inventoryRestoredAt: null,
    createdAt: now,
    updatedAt: now,
  });
}

function order(): Order {
  return Object.assign(new Order(), {
    id: '01ca445a-6b12-4994-a646-d6ebf7ad847d',
    orderNumber: 'ARV-1405-0019',
    recipientName: 'مشتری تست',
    amountRial: '2000000',
    status: OrderStatus.DELIVERED,
    paymentStatus: OrderPaymentStatus.PAID,
    inventoryReservationStatus: InventoryReservationStatus.COMMITTED,
  });
}

function harness(initialStatus: ReturnStatus) {
  const request = returnRequest(initialStatus);
  const currentOrder = order();
  const item = Object.assign(new OrderItem(), {
    orderId: currentOrder.id,
    productId: 10,
    quantity: 2,
  });
  const product = Object.assign(new Product(), { id: 10, stock: 5 });
  const auditEvents: Array<Record<string, unknown>> = [];
  const inventoryMovements: InventoryMovement[] = [];

  const returnRepository = {
    findOne: async () => request,
    save: async (value: ReturnRequest) => value,
  };
  const orderRepository = {
    findOne: async () => currentOrder,
    save: async (value: Order) => value,
  };
  const itemRepository = {
    findBy: async () => [item],
  };
  const productRepository = {
    find: async () => [product],
    save: async (values: Product[]) => values,
  };
  const movementRepository = {
    create: (value: Partial<InventoryMovement>) => value as InventoryMovement,
    save: async (values: InventoryMovement[]) => {
      inventoryMovements.push(...values);
      return values;
    },
  };
  const manager = {
    getRepository: (entity: unknown) => {
      if (entity === ReturnRequest) return returnRepository;
      if (entity === Order) return orderRepository;
      if (entity === OrderItem) return itemRepository;
      if (entity === Product) return productRepository;
      if (entity === InventoryMovement) return movementRepository;
      throw new Error('unexpected repository');
    },
  } as unknown as EntityManager;
  const dataSource = {
    manager,
    transaction: async <T>(callback: (value: EntityManager) => Promise<T>) =>
      callback(manager),
  } as DataSource;
  const audit = {
    record: async (event: Record<string, unknown>) => {
      auditEvents.push(event);
    },
  } as unknown as AuditService;

  return {
    request,
    order: currentOrder,
    product,
    auditEvents,
    inventoryMovements,
    service: new ReturnManagementService(dataSource, audit),
  };
}

test('return state machine contains only the final Task 19 transitions', () => {
  assert.deepEqual(RETURN_TRANSITIONS, {
    submitted: ['approved', 'rejected', 'canceled'],
    approved: ['received'],
    rejected: [],
    received: ['refund_pending'],
    refund_pending: ['refunded', 'refund_failed'],
    refunded: [],
    refund_failed: ['refund_pending'],
    canceled: [],
  });
});

test('inventory is restored once only when approved enters received', async () => {
  const state = harness(ReturnStatus.APPROVED);
  await state.service.transition(
    state.request.id,
    { status: ReturnStatus.RECEIVED },
    'admin-1',
    trace,
  );
  assert.equal(state.product.stock, 7);
  assert.ok(state.request.inventoryRestoredAt);
  assert.equal(state.inventoryMovements.length, 1);
  assert.equal(
    state.auditEvents.filter(
      (event) => event.action === 'inventory.return_restored',
    ).length,
    1,
  );

  await assert.rejects(
    state.service.transition(
      state.request.id,
      { status: ReturnStatus.RECEIVED },
      'admin-1',
      trace,
    ),
    (error: unknown) =>
      error instanceof ConflictException &&
      JSON.stringify(error.getResponse()).includes('INVALID_RETURN_TRANSITION'),
  );
  assert.equal(state.product.stock, 7);
});

test('refund pending, failure, retry and success synchronize return, order and payment', async () => {
  const state = harness(ReturnStatus.RECEIVED);
  await state.service.transition(
    state.request.id,
    {
      status: ReturnStatus.REFUND_PENDING,
      refundAmountRial: '1500000',
    },
    'admin-1',
    trace,
  );
  assert.equal(state.request.refundAmountRial, '1500000');
  assert.ok(state.request.refundRequestedAt);
  assert.equal(state.order.status, OrderStatus.REFUND_PENDING);
  assert.equal(state.order.paymentStatus, OrderPaymentStatus.REFUND_PENDING);

  await state.service.transition(
    state.request.id,
    {
      status: ReturnStatus.REFUND_FAILED,
      refundError: 'provider timeout',
    },
    'admin-1',
    trace,
  );
  assert.equal(state.request.refundError, 'provider timeout');
  assert.ok(state.request.refundFailedAt);

  const firstRequestedAt = state.request.refundRequestedAt;
  await state.service.transition(
    state.request.id,
    { status: ReturnStatus.REFUND_PENDING },
    'admin-1',
    trace,
  );
  assert.equal(state.request.refundRequestedAt, firstRequestedAt);

  await state.service.transition(
    state.request.id,
    {
      status: ReturnStatus.REFUNDED,
      refundReference: '  REF-SEP-019  ',
    },
    'admin-1',
    trace,
  );
  assert.equal(state.request.refundReference, 'REF-SEP-019');
  assert.ok(state.request.refundedAt);
  assert.equal(state.order.status, OrderStatus.REFUNDED);
  assert.equal(state.order.paymentStatus, OrderPaymentStatus.REFUNDED);
});

test('refunded cannot be persisted without a refund reference', async () => {
  const state = harness(ReturnStatus.REFUND_PENDING);
  state.order.status = OrderStatus.REFUND_PENDING;
  state.order.paymentStatus = OrderPaymentStatus.REFUND_PENDING;
  await assert.rejects(
    state.service.transition(
      state.request.id,
      { status: ReturnStatus.REFUNDED },
      'admin-1',
      trace,
    ),
    (error: unknown) =>
      error instanceof ConflictException &&
      JSON.stringify(error.getResponse()).includes('REFUND_REFERENCE_REQUIRED'),
  );
  assert.equal(state.request.status, ReturnStatus.REFUND_PENDING);
  assert.equal(state.order.paymentStatus, OrderPaymentStatus.REFUND_PENDING);
});

test('migration, typed endpoints and refund fields are present', async () => {
  const [entity, migration, controller, dto, openApiText] = await Promise.all([
    read('src/entities/entities.ts'),
    read('src/migrations/1722200000012-return-refund-fields.ts'),
    read('src/returns/returns.controller.ts'),
    read('src/returns/dto/update-return-status.dto.ts'),
    read('openapi.json'),
  ]);
  for (const field of [
    'refundReference',
    'refundAmountRial',
    'refundRequestedAt',
    'refundedAt',
    'refundFailedAt',
    'refundError',
    'inventoryRestoredAt',
  ]) {
    assert.match(entity, new RegExp(`\\b${field}\\b`));
  }
  assert.match(migration, /RENAME VALUE 'requested' TO 'submitted'/);
  assert.match(migration, /WITH returned_quantities AS/);
  assert.match(migration, /inventory_restored_at IS NULL/);
  assert.match(controller, /@Post\(':orderNumber\/return'\)/);
  assert.match(controller, /@Get\(\)/);
  assert.match(controller, /@Patch\(':id\/status'\)/);
  assert.match(dto, /REFUND_REFERENCE_REQUIRED|ReturnStatus\.REFUNDED|refundReference/);
  const openApi = JSON.parse(openApiText) as { paths: Record<string, unknown> };
  assert.ok(openApi.paths['/api/orders/{orderNumber}/return']);
  assert.ok(openApi.paths['/api/admin/returns']);
  assert.ok(openApi.paths['/api/admin/returns/{id}/status']);
});
