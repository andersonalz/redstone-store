import 'reflect-metadata';
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import type { QueryRunner } from 'typeorm';
import { releaseMigrations } from '../src/migrations';
import {
  canonicalizeCheckoutPayload,
  checkoutRequestHash,
} from '../src/orders/checkout-canonical';
import type { CreateCheckoutDto } from '../src/orders/dto/checkout.dto';
import { isRetryableCheckoutTransactionError } from '../src/orders/orders.service';

function checkout(overrides: Partial<CreateCheckoutDto> = {}): CreateCheckoutDto {
  return {
    acceptedQuoteId: '00000000-0000-4000-8000-000000000000',
    acceptedQuoteHash: '0'.repeat(64),
    items: [
      { productId: 9, quantity: 1 },
      { productId: 2, quantity: 2 },
      { productId: 9, quantity: 3 },
    ],
    shippingMethod: 'post',
    couponCode: ' save_10 ',
    paymentProvider: 'sep',
    recipient: {
      firstName: '  پویا  ',
      lastName: 'فر',
      phone: '09121234567',
      email: 'USER@Example.Test',
    },
    address: {
      province: ' تهران ',
      city: 'تهران',
      address: 'خیابان  اصلی، پلاک ۱۰',
      postalCode: '1234567890',
      unit: ' ۲ ',
    },
    idempotencyKey: '11111111-1111-4111-8111-111111111111',
    ...overrides,
  };
}

test('canonical checkout aggregates, sorts and normalizes before SHA-256', () => {
  const first = canonicalizeCheckoutPayload('user-1', checkout());
  const second = canonicalizeCheckoutPayload(
    'user-1',
    checkout({
      items: [
        { productId: 2, quantity: 2 },
        { productId: 9, quantity: 4 },
      ],
      couponCode: 'SAVE_10',
      recipient: {
        firstName: 'پویا',
        lastName: 'فر',
        phone: '09121234567',
        email: 'user@example.test',
      },
      address: {
        province: 'تهران',
        city: 'تهران',
        address: 'خیابان اصلی، پلاک ۱۰',
        postalCode: '1234567890',
        unit: '۲',
      },
    }),
  );

  assert.deepEqual(first.items, [
    { productId: 2, quantity: 2 },
    { productId: 9, quantity: 4 },
  ]);
  assert.equal(checkoutRequestHash(first), checkoutRequestHash(second));
  assert.match(checkoutRequestHash(first), /^[0-9a-f]{64}$/);
});

test('cart, address and provider-bound fields change the request hash', () => {
  const base = checkoutRequestHash(
    canonicalizeCheckoutPayload('user-1', checkout()),
  );
  const changedAddress = checkoutRequestHash(
    canonicalizeCheckoutPayload(
      'user-1',
      checkout({
        address: { ...checkout().address, postalCode: '9999999999' },
      }),
    ),
  );
  const changedCart = checkoutRequestHash(
    canonicalizeCheckoutPayload(
      'user-1',
      checkout({ items: [{ productId: 2, quantity: 1 }] }),
    ),
  );

  assert.notEqual(changedAddress, base);
  assert.notEqual(changedCart, base);
});

test('only PostgreSQL deadlock and serialization failures are retryable', () => {
  assert.equal(isRetryableCheckoutTransactionError({ code: '40P01' }), true);
  assert.equal(
    isRetryableCheckoutTransactionError({ driverError: { code: '40001' } }),
    true,
  );
  assert.equal(isRetryableCheckoutTransactionError({ code: '23505' }), false);
  assert.equal(isRetryableCheckoutTransactionError(new Error('business')), false);
});

test('migration enforces stock invariants and durable ledgers', () => {
  const migration = readFileSync(
    resolve(
      process.cwd(),
      'src/migrations/1722200000014-commerce-transaction-core.ts',
    ),
    'utf8',
  );
  assert.match(migration, /CHECK \(stock >= 0\)/);
  assert.match(migration, /CHECK \(reserved_stock >= 0\)/);
  assert.match(migration, /CHECK \(reserved_stock <= stock\)/);
  assert.match(migration, /CREATE TABLE inventory_reservations/);
  assert.match(migration, /CREATE TABLE inventory_reservation_lines/);
  assert.match(migration, /CREATE TABLE inventory_movements/);
  assert.match(migration, /CREATE TABLE checkout_idempotency_records/);
  assert.match(migration, /response_snapshot jsonb/);
});

test('migration applies and rolls back on an empty PostgreSQL-compatible database', async () => {
  const database = new PGlite();
  const runner = {
    query: (sql: string) => database.exec(sql),
  } as unknown as QueryRunner;
  try {
    for (const Migration of releaseMigrations) {
      await new Migration().up(runner);
    }
    const tables = await database.query<{ table_name: string }>(`
      SELECT table_name
      FROM information_schema.tables
      WHERE table_schema = 'public'
        AND table_name IN (
          'inventory_reservations',
          'inventory_reservation_lines',
          'inventory_movements',
          'checkout_idempotency_records'
        )
    `);
    assert.equal(tables.rows.length, 4);
    const FinalizationMigration = releaseMigrations.find((migration) => migration.name.includes('CommerceCoreFinalization'))!;
    const HardeningMigration = releaseMigrations.find((migration) => migration.name.includes('CommerceCoreHardening'))!;
    const Task24Migration = releaseMigrations.find((migration) => migration.name.includes('CommerceTransactionCore'))!;
    await new FinalizationMigration().down(runner);
    await new HardeningMigration().down(runner);
    await new Task24Migration().down(runner);
    const afterRollback = await database.query<{ count: number }>(`
      SELECT COUNT(*)::integer AS count
      FROM information_schema.tables
      WHERE table_schema = 'public'
        AND table_name = 'inventory_movements'
    `);
    assert.equal(afterRollback.rows[0].count, 0);
  } finally {
    await database.close();
  }
});

test('migration backfills a previous-version reservation without changing stock', async () => {
  const database = new PGlite();
  const runner = {
    query: (sql: string) => database.exec(sql),
  } as unknown as QueryRunner;
  try {
    const task24Index = releaseMigrations.findIndex((migration) =>
      migration.name.includes('CommerceTransactionCore'),
    );
    for (const Migration of releaseMigrations.slice(0, task24Index)) {
      await new Migration().up(runner);
    }
    await database.exec(`
      INSERT INTO users (id, email, full_name, password_hash)
      VALUES ('11111111-1111-4111-8111-111111111111', 'legacy@test', 'Legacy', 'x');
      INSERT INTO products (
        id, slug, sku, title, category, category_label,
        price_toman, difficulty, stock, reserved_stock
      ) VALUES (1, 'legacy', 'LEG-1', 'Legacy product', 'test', 'Test',
                100000, 'easy', 5, 2);
      INSERT INTO orders (
        id, order_number, gateway_order_id, user_id, status,
        payment_method, payment_provider, subtotal_toman, shipping_toman,
        discount_toman, total_toman, amount_rial, recipient_name, phone,
        province, city, address, postal_code, unit, shipping_method,
        reservation_expires_at, checkout_idempotency_key
      ) VALUES (
        '22222222-2222-4222-8222-222222222222', 'ARV-LEGACY',
        'legacy-gateway', '11111111-1111-4111-8111-111111111111',
        'pending_payment', 'online', 'sep', 200000, 0, 0, 200000, 2000000,
        'Legacy User', '09121234567', 'Tehran', 'Tehran', 'Address',
        '1234567890', '', 'post', now() + interval '20 minutes',
        '33333333-3333-4333-8333-333333333333'
      );
      INSERT INTO order_items (
        order_id, product_id, sku, title, quantity,
        unit_price_toman, line_total_toman
      ) VALUES (
        '22222222-2222-4222-8222-222222222222', 1, 'LEG-1',
        'Legacy product', 2, 100000, 200000
      );
    `);
    const Task24Migration = releaseMigrations.find((migration) => migration.name.includes('CommerceTransactionCore'))!;
    const HardeningMigration = releaseMigrations.find((migration) => migration.name.includes('CommerceCoreHardening'))!;
    await new Task24Migration().up(runner);
    await new HardeningMigration().up(runner);
    const result = await database.query<{
      reserved_stock: number;
      quantity: number;
      status: string;
      status_code: number;
    }>(`
      SELECT product.reserved_stock, line.quantity, line.status,
             idempotency.status_code
      FROM products product
      INNER JOIN inventory_reservation_lines line
        ON line.product_id = product.id
      INNER JOIN checkout_idempotency_records idempotency
        ON idempotency.order_id = line.order_id
    `);
    assert.deepEqual(result.rows, [
      {
        reserved_stock: 2,
        quantity: 2,
        status: 'reserved',
        status_code: 201,
      },
    ]);
  } finally {
    await database.close();
  }
});

test('OpenAPI publishes every Task 24 endpoint and the complete snapshot schema', () => {
  const openapi = JSON.parse(
    readFileSync(resolve(process.cwd(), 'openapi.json'), 'utf8'),
  ) as {
    paths: Record<string, unknown>;
    components: { schemas: Record<string, { properties?: Record<string, unknown> }> };
  };
  assert.ok(openapi.paths['/api/checkout/quote']);
  assert.ok(openapi.paths['/api/checkout']);
  assert.ok(openapi.paths['/api/orders/{orderId}/cancel-for-recheckout']);
  assert.ok(openapi.paths['/api/orders/{orderNumber}']);
  assert.ok(openapi.paths['/api/orders/{orderNumber}/checkout-snapshot']);
  const snapshot = openapi.components.schemas.CheckoutResponseDto.properties;
  for (const field of [
    'items',
    'recipient',
    'address',
    'shippingMethod',
    'coupon',
    'subtotalToman',
    'discountToman',
    'shippingToman',
    'totalToman',
    'amountRial',
    'reservationExpiresAt',
    'checkoutRequestHash',
  ]) {
    assert.ok(snapshot?.[field], `missing CheckoutResponseDto.${field}`);
  }
});
