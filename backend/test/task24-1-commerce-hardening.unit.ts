import 'reflect-metadata';
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import type { DataSource, EntityManager, QueryRunner, Repository } from 'typeorm';
import { InventoryMovementType } from '../src/common/enums/inventory-movement-type.enum';
import { InventoryReservationStatus } from '../src/common/enums/inventory-reservation-status.enum';
import { OrderStatus } from '../src/common/enums/order-status.enum';
import {
  InventoryMovement,
  InventoryReservation,
  InventoryReservationLine,
  Order,
  OrderItem,
  Product,
} from '../src/entities/entities';
import { releaseMigrations } from '../src/migrations';
import {
  canonicalizeCheckoutPayload,
  checkoutRequestHash,
} from '../src/orders/checkout-canonical';
import type { CreateCheckoutDto } from '../src/orders/dto/checkout.dto';
import {
  expectedReservationStatusForOrder,
  InventoryLedgerIntegrityService,
} from '../src/orders/inventory-ledger-integrity.service';

function checkout(quoteHash = 'a'.repeat(64)): CreateCheckoutDto {
  return {
    acceptedQuoteId: '11111111-1111-4111-8111-111111111111',
    acceptedQuoteHash: quoteHash,
    idempotencyKey: '22222222-2222-4222-8222-222222222222',
    items: [{ productId: 1, quantity: 1 }],
    shippingMethod: 'post',
    paymentProvider: 'sep',
    recipient: {
      firstName: 'پویا',
      lastName: 'فر',
      phone: '09121234567',
    },
    address: {
      province: 'تهران',
      city: 'تهران',
      address: 'خیابان اصلی، پلاک ۱۰',
      postalCode: '1234567890',
    },
  };
}

test('accepted quote id and hash are part of the idempotency request hash', () => {
  const first = checkoutRequestHash(
    canonicalizeCheckoutPayload('user-1', checkout('a'.repeat(64))),
  );
  const changedHash = checkoutRequestHash(
    canonicalizeCheckoutPayload('user-1', checkout('b'.repeat(64))),
  );
  const changedId = checkoutRequestHash(
    canonicalizeCheckoutPayload('user-1', {
      ...checkout('a'.repeat(64)),
      acceptedQuoteId: '33333333-3333-4333-8333-333333333333',
    }),
  );
  assert.notEqual(changedHash, first);
  assert.notEqual(changedId, first);
});

test('order lifecycle maps to the only valid reservation terminal state', () => {
  assert.equal(
    expectedReservationStatusForOrder(OrderStatus.PENDING_PAYMENT),
    InventoryReservationStatus.RESERVED,
  );
  assert.equal(
    expectedReservationStatusForOrder(OrderStatus.PAID),
    InventoryReservationStatus.COMMITTED,
  );
  assert.equal(
    expectedReservationStatusForOrder(OrderStatus.CANCELED),
    InventoryReservationStatus.RELEASED,
  );
});

test('hardening migration enforces one terminal movement and immutable snapshots', async () => {
  const database = new PGlite();
  const runner = { query: (sql: string) => database.exec(sql) } as unknown as QueryRunner;
  try {
    for (const Migration of releaseMigrations) await new Migration().up(runner);
    await database.exec(`
      INSERT INTO users (id, email, full_name, password_hash)
      VALUES ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'hardening@test', 'Hardening', 'x');
      INSERT INTO products (
        id, slug, sku, title, category, category_label,
        price_toman, difficulty, stock, reserved_stock
      ) VALUES (1, 'hardening', 'HARD-1', 'Hardening', 'test', 'Test',
                100000, 'easy', 5, 1);
      INSERT INTO orders (
        id, order_number, gateway_order_id, user_id, status,
        payment_method, payment_provider, subtotal_toman, shipping_toman,
        discount_toman, total_toman, amount_rial, recipient_name,
        recipient_first_name, recipient_last_name, phone, province, city,
        address, postal_code, unit, shipping_method,
        inventory_reservation_status, reservation_expires_at,
        checkout_request_hash
      ) VALUES (
        'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'ARV-HARD', 'hard-gateway',
        'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'pending_payment',
        'online', 'sep', 100000, 0, 0, 100000, 1000000, 'Hard User',
        'Hard', 'User', '09121234567', 'Tehran', 'Tehran', 'Address',
        '1234567890', '', 'post', 'reserved', now() + interval '20 minutes',
        repeat('a', 64)
      );
      INSERT INTO order_items (
        order_id, product_id, sku, title, quantity,
        unit_price_toman, line_total_toman
      ) VALUES ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 1, 'HARD-1',
                'Hardening', 1, 100000, 100000);
      INSERT INTO inventory_reservations (
        id, order_id, status, reserved_at, expires_at
      ) VALUES ('cccccccc-cccc-4ccc-8ccc-cccccccccccc',
                'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'reserved', now(),
                now() + interval '20 minutes');
      INSERT INTO inventory_reservation_lines (
        id, reservation_id, order_id, product_id, quantity, status,
        reserved_at, expires_at
      ) VALUES ('dddddddd-dddd-4ddd-8ddd-dddddddddddd',
                'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
                'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 1, 1, 'reserved',
                now(), now() + interval '20 minutes');
      INSERT INTO inventory_movements (
        product_id, order_id, reservation_line_id, type,
        quantity, stock_delta, reserved_delta
      ) VALUES
        (1, 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
         'dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'reserve', 1, 0, 1),
        (1, 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
         'dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'commit', 1, -1, -1);
    `);

    await assert.rejects(
      database.exec(`
        INSERT INTO inventory_movements (
          product_id, order_id, reservation_line_id, type,
          quantity, stock_delta, reserved_delta
        ) VALUES (1, 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
          'dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'release', 1, 0, -1)
      `),
      (error: unknown) =>
        Boolean(error && typeof error === 'object' && (error as { code?: string }).code === '23505'),
    );
    await assert.rejects(
      database.exec(`
        UPDATE orders SET subtotal_toman = 999999
        WHERE id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
      `),
      (error: unknown) =>
        Boolean(error && typeof error === 'object' && (error as { code?: string }).code === '23514'),
    );

    const HardeningMigration = releaseMigrations.find((migration) =>
      migration.name.includes('CommerceCoreHardening'),
    )!;
    await new HardeningMigration().down(runner);
    const tables = await database.query<{ table_name: string }>(`
      SELECT table_name FROM information_schema.tables
      WHERE table_schema = 'public'
        AND table_name IN ('checkout_quotes', 'inventory_movements')
    `);
    assert.deepEqual(tables.rows.map((row) => row.table_name), ['inventory_movements']);
  } finally {
    await database.close();
  }
});

test('integrity repair fixes only deterministic counters and leaves terminal conflicts', async () => {
  const now = new Date('2026-08-01T08:00:00.000Z');
  const product = { id: 1, stock: 5, reservedStock: 0 } as Product;
  const order = {
    id: 'order-1',
    status: OrderStatus.PENDING_PAYMENT,
    createdAt: now,
  } as Order;
  const item = { orderId: order.id, productId: 1, quantity: 1 } as OrderItem;
  const reservation = {
    id: 'reservation-1',
    orderId: order.id,
    status: InventoryReservationStatus.RESERVED,
    createdAt: now,
  } as InventoryReservation;
  const line = {
    id: 'line-1',
    reservationId: reservation.id,
    orderId: order.id,
    productId: 1,
    quantity: 1,
    status: InventoryReservationStatus.RESERVED,
  } as InventoryReservationLine;
  const reserve = {
    id: '1',
    reservationLineId: line.id,
    orderId: order.id,
    productId: 1,
    type: InventoryMovementType.RESERVE,
    quantity: 1,
    stockDelta: 0,
    reservedDelta: 1,
  } as InventoryMovement;
  const state = new Map<unknown, unknown[]>([
    [Product, [product]],
    [Order, [order]],
    [OrderItem, [item]],
    [InventoryReservation, [reservation]],
    [InventoryReservationLine, [line]],
    [InventoryMovement, [reserve]],
  ]);
  const manager = {
    getRepository: (entity: unknown) => ({
      find: async () => state.get(entity) ?? [],
      save: async <T>(value: T) => value,
    } as unknown as Repository<never>),
  } as unknown as EntityManager;
  const dataSource = {
    manager,
    transaction: async <T>(
      _isolation: string,
      work: (transactionManager: EntityManager) => Promise<T>,
    ) => work(manager),
  } as unknown as DataSource;
  const service = new InventoryLedgerIntegrityService(dataSource);

  const repaired = await service.reconcile();
  assert.equal(product.reservedStock, 1);
  assert.equal(repaired.healthy, true);
  assert.equal(repaired.repairedIssues[0]?.type, 'reserved_counter_mismatch');

  state.get(InventoryMovement)!.push(
    {
      ...reserve,
      id: '2',
      type: InventoryMovementType.COMMIT,
      stockDelta: -1,
      reservedDelta: -1,
    } as InventoryMovement,
    {
      ...reserve,
      id: '3',
      type: InventoryMovementType.RELEASE,
      stockDelta: 0,
      reservedDelta: -1,
    } as InventoryMovement,
  );
  const ambiguous = await service.reconcile();
  assert.equal(ambiguous.healthy, false);
  assert.ok(
    ambiguous.issues.some((issue) => issue.type === 'commit_release_conflict'),
  );
  assert.equal(ambiguous.repairedIssues.length, 0);
});
