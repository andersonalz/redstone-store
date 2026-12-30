import 'reflect-metadata';
import { createHash } from 'node:crypto';
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import type { QueryRunner } from 'typeorm';
import { releaseMigrations } from '../src/migrations';
import { CommerceCoreClosure1722200000019 } from '../src/migrations/1722200000019-commerce-core-closure';
import {
  CHECKOUT_CANONICAL_VERSION,
  canonicalizeCheckoutPayload,
  checkoutQuoteRequestHash,
  checkoutRequestHash,
} from '../src/orders/checkout-canonical';
import type { CreateCheckoutDto } from '../src/orders/dto/checkout.dto';

const input: CreateCheckoutDto = {
  acceptedQuoteId: '00000000-0000-4000-8000-000000000000',
  acceptedQuoteHash: '0'.repeat(64),
  items: [{ productId: 2, quantity: 1 }, { productId: 2, quantity: 2 }],
  shippingMethod: 'post',
  couponCode: ' save ',
  paymentProvider: 'sep',
  recipient: {
    firstName: ' پویا ', lastName: 'فر', phone: '09121234567',
    email: 'USER@EXAMPLE.TEST',
  },
  address: {
    province: ' تهران ', city: 'تهران', address: 'خیابان  اصلی پلاک ۱',
    postalCode: '1234567890', unit: ' ۲ ',
  },
  idempotencyKey: '11111111-1111-4111-8111-111111111111',
};

function stableJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  const object = value as Record<string, unknown>;
  return `{${Object.keys(object).sort().map((key) => `${JSON.stringify(key)}:${stableJson(object[key])}`).join(',')}}`;
}

test('canonical version 1 is explicit and preserves previously committed request digests', () => {
  const payload = canonicalizeCheckoutPayload('user-1', input);
  assert.equal(payload.canonicalVersion, CHECKOUT_CANONICAL_VERSION);
  const { canonicalVersion: _version, ...legacyVersionOnePayload } = payload;
  const legacyDigest = createHash('sha256')
    .update(stableJson(legacyVersionOnePayload), 'utf8')
    .digest('hex');
  assert.equal(checkoutRequestHash(payload), legacyDigest);
});

test('quote canonical version 1 preserves active quote request digests', () => {
  const versionedQuoteRequest = {
    canonicalVersion: CHECKOUT_CANONICAL_VERSION,
    items: [{ productId: 2, quantity: 3 }],
    shippingMethod: 'post' as const,
    couponCode: 'SAVE',
  };
  const { canonicalVersion: _version, ...legacyQuoteRequest } =
    versionedQuoteRequest;
  const legacyDigest = createHash('sha256')
    .update(stableJson(legacyQuoteRequest), 'utf8')
    .digest('hex');
  assert.equal(checkoutQuoteRequestHash(versionedQuoteRequest), legacyDigest);
});

test('closure migration persists versions and database-level idempotency invariants', async () => {
  const database = new PGlite();
  const runner = { query: (sql: string) => database.exec(sql) } as unknown as QueryRunner;
  try {
    for (const Migration of releaseMigrations) await new Migration().up(runner);
    const columns = await database.query<{ table_name: string; column_name: string }>(`
      SELECT table_name, column_name
      FROM information_schema.columns
      WHERE table_schema='public' AND (
        (table_name='orders' AND column_name='checkout_canonical_version') OR
        (table_name='checkout_quotes' AND column_name='canonical_version') OR
        (table_name='checkout_idempotency_records' AND column_name='canonical_version')
      ) ORDER BY table_name, column_name
    `);
    assert.equal(columns.rows.length, 3);
    const trigger = await database.query<{ count: number }>(`
      SELECT COUNT(*)::integer count
      FROM pg_trigger
      WHERE tgname = 'trg_orders_checkout_canonical_version_immutable'
        AND NOT tgisinternal
    `);
    assert.equal(trigger.rows[0].count, 1);

    await database.exec(`
      INSERT INTO users(id,email,full_name,password_hash)
      VALUES('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','closure@test','Closure','x');
    `);
    await assert.rejects(database.exec(`
      INSERT INTO checkout_idempotency_records(
        user_id,idempotency_key,request_hash,order_id,status_code,response_snapshot
      ) VALUES(
        'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',repeat('a',64),NULL,201,NULL
      )
    `), /chk_checkout_idempotency_result_atomic|check constraint/i);
    await assert.rejects(database.exec(`
      INSERT INTO checkout_idempotency_records(
        user_id,idempotency_key,request_hash
      ) VALUES(
        'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        'cccccccc-cccc-4ccc-8ccc-cccccccccccc','not-a-sha256'
      )
    `), /chk_checkout_idempotency_request_hash_format|check constraint/i);
  } finally {
    await database.close();
  }
});

test('closure migration is reversible without touching prior Task 24 ledgers', async () => {
  const database = new PGlite();
  const runner = { query: (sql: string) => database.exec(sql) } as unknown as QueryRunner;
  try {
    const closureIndex = releaseMigrations.findIndex((Migration) => Migration === CommerceCoreClosure1722200000019);
    for (const Migration of releaseMigrations.slice(0, closureIndex + 1)) await new Migration().up(runner);
    await new CommerceCoreClosure1722200000019().down(runner);
    const versionColumns = await database.query<{ count: number }>(`
      SELECT COUNT(*)::integer count FROM information_schema.columns
      WHERE table_schema='public' AND column_name IN ('canonical_version','checkout_canonical_version')
    `);
    assert.equal(versionColumns.rows[0].count, 0);
    const ledger = await database.query<{ count: number }>(`
      SELECT COUNT(*)::integer count FROM information_schema.tables
      WHERE table_schema='public' AND table_name='inventory_movements'
    `);
    assert.equal(ledger.rows[0].count, 1);
  } finally {
    await database.close();
  }
});

test('OpenAPI exposes canonical versions with the immutable quote and order snapshots', () => {
  const openapi = JSON.parse(readFileSync(resolve(process.cwd(), 'openapi.json'), 'utf8')) as {
    components: { schemas: Record<string, { properties?: Record<string, unknown> }> };
  };
  assert.ok(openapi.components.schemas.CheckoutQuoteDto.properties?.canonicalVersion);
  assert.ok(openapi.components.schemas.CheckoutResponseDto.properties?.checkoutCanonicalVersion);
});
