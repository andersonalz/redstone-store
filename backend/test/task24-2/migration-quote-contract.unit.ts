import 'reflect-metadata';
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { ConfigService } from '@nestjs/config';
import type { Request } from 'express';
import type { EntityManager, QueryRunner, Repository } from 'typeorm';
import { CheckoutQuoteRecord } from '../../src/entities/entities';
import { releaseMigrations } from '../../src/migrations';
import { CommerceCoreFinalization1722200000016 } from '../../src/migrations/1722200000016-commerce-core-finalization';
import {
  type ActualIndexDefinition,
  validateCommerceIndexDefinitions,
} from '../../src/orders/commerce-index-definitions';
import { CheckoutQuoteService } from '../../src/orders/checkout-quote.service';
import { quoteRateLimitKeys } from '../../src/security/rate-limit/rate-limit.service';

const runnerFor = (database: PGlite) => ({
  query: (sql: string) => database.exec(sql),
}) as unknown as QueryRunner;

test('order item update, delete and additional insert are blocked by database trigger', async () => {
  const database = new PGlite();
  const runner = runnerFor(database);
  try {
    for (const Migration of releaseMigrations) await new Migration().up(runner);
    await database.exec(`
      INSERT INTO users(id,email,full_name,password_hash) VALUES('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','snapshot@test','Snapshot','x');
      INSERT INTO products(id,slug,sku,title,category,category_label,price_toman,difficulty,stock,reserved_stock)
        VALUES(1,'snapshot','SNAP-1','Snapshot','test','Test',100,'easy',5,0);
      INSERT INTO checkout_quotes(id,quote_hash,request_hash,request_snapshot,response_snapshot,expires_at)
        VALUES('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',repeat('b',64),repeat('c',64),'{}','{}',now()+interval '1 hour');
      INSERT INTO orders(id,order_number,gateway_order_id,user_id,status,payment_method,payment_provider,
        subtotal_toman,shipping_toman,discount_toman,total_toman,amount_rial,recipient_name,
        recipient_first_name,recipient_last_name,phone,province,city,address,postal_code,unit,
        shipping_method,inventory_reservation_status,reservation_expires_at,checkout_request_hash,
        accepted_quote_id,accepted_quote_hash)
      VALUES('cccccccc-cccc-4ccc-8ccc-cccccccccccc','ARV-SNAP','gateway-snap',
        'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','pending_payment','online','sep',100,0,0,100,1000,
        'Test User','Test','User','09120000000','Tehran','Tehran','Address','1234567890','','post',
        'reserved',now()+interval '20 minutes',repeat('a',64),
        'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',repeat('b',64));
      SELECT set_config('app.commerce_snapshot_mutation_mode','checkout_create',true);
      INSERT INTO order_items(order_id,product_id,sku,title,quantity,unit_price_toman,line_total_toman)
        VALUES('cccccccc-cccc-4ccc-8ccc-cccccccccccc',1,'SNAP-1','Snapshot',1,100,100);
    `);
    for (const sql of [
      `UPDATE order_items SET quantity=2 WHERE order_id='cccccccc-cccc-4ccc-8ccc-cccccccccccc'`,
      `UPDATE order_items SET unit_price_toman=200 WHERE order_id='cccccccc-cccc-4ccc-8ccc-cccccccccccc'`,
      `UPDATE order_items SET title='Changed' WHERE order_id='cccccccc-cccc-4ccc-8ccc-cccccccccccc'`,
      `DELETE FROM order_items WHERE order_id='cccccccc-cccc-4ccc-8ccc-cccccccccccc'`,
      `INSERT INTO order_items(order_id,product_id,sku,title,quantity,unit_price_toman,line_total_toman) VALUES('cccccccc-cccc-4ccc-8ccc-cccccccccccc',1,'SNAP-X','Additional',1,100,100)`,
    ]) {
      await assert.rejects(database.exec(sql), (error: unknown) =>
        Boolean(error && typeof error === 'object' && (error as { code?: string }).code === '23514'));
    }
  } finally { await database.close(); }
});

test('migration preflight detects a missing reserve movement', async () => {
  const database = new PGlite();
  const runner = runnerFor(database);
  try {
    const finalizationIndex = releaseMigrations.findIndex(
      (Migration) => Migration === CommerceCoreFinalization1722200000016,
    );
    for (const Migration of releaseMigrations.slice(0, finalizationIndex)) {
      await new Migration().up(runner);
    }
    await database.exec(`
      INSERT INTO users(id,email,full_name,password_hash) VALUES('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','preflight@test','Preflight','x');
      INSERT INTO products(id,slug,sku,title,category,category_label,price_toman,difficulty,stock,reserved_stock)
        VALUES(1,'preflight','PRE-1','Preflight','test','Test',100,'easy',5,1);
      INSERT INTO orders(id,order_number,gateway_order_id,user_id,status,payment_method,subtotal_toman,shipping_toman,
        discount_toman,total_toman,amount_rial,recipient_name,recipient_first_name,recipient_last_name,phone,
        province,city,address,postal_code,unit,shipping_method,inventory_reservation_status,reservation_expires_at,checkout_request_hash)
      VALUES('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','ARV-PRE','gateway-pre','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        'pending_payment','online',100,0,0,100,1000,'Test User','Test','User','09120000000','Tehran','Tehran','Address',
        '1234567890','','post','reserved',now()+interval '20 minutes',repeat('a',64));
      INSERT INTO order_items(order_id,product_id,sku,title,quantity,unit_price_toman,line_total_toman)
        VALUES('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',1,'PRE-1','Preflight',1,100,100);
      INSERT INTO inventory_reservations(id,order_id,status,reserved_at,expires_at)
        VALUES('cccccccc-cccc-4ccc-8ccc-cccccccccccc','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','reserved',now(),now()+interval '20 minutes');
      INSERT INTO inventory_reservation_lines(id,reservation_id,order_id,product_id,quantity,status,reserved_at,expires_at)
        VALUES('dddddddd-dddd-4ddd-8ddd-dddddddddddd','cccccccc-cccc-4ccc-8ccc-cccccccccccc',
          'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',1,1,'reserved',now(),now()+interval '20 minutes');
    `);
    await assert.rejects(new CommerceCoreFinalization1722200000016().up(runner), /missing_reserve_movement/);
  } finally { await database.close(); }
});

test('index verifier rejects correct name with wrong definition', () => {
  const correct = (name: string, predicate: string): ActualIndexDefinition => ({
    schema_name: 'public', table_name: 'inventory_movements', index_name: name,
    index_method: 'btree', is_unique: true,
    index_definition: '', predicate, columns: ['reservation_line_id'],
  });
  const rows = [
    correct('ux_inventory_movement_terminal_transition', `reservation_line_id IS NOT NULL AND type = ANY (ARRAY['commit','release'])`),
    correct('ux_inventory_movement_reserve', `reservation_line_id IS NOT NULL AND type = 'reserve'`),
  ];
  assert.deepEqual(validateCommerceIndexDefinitions(rows), []);
  rows[0].is_unique = false;
  assert.ok(validateCommerceIndexDefinitions(rows).some((error) => error.endsWith(': unique')));
});

function quoteService(values: Record<string, string> = {}): CheckoutQuoteService {
  return new CheckoutQuoteService({ get: (name: string) => values[name] } as ConfigService);
}

test('expired unused quote is deleted in bounded cleanup batch', async () => {
  const deleted: string[][] = [];
  const manager = {
    query: async () => [{ id: 'unused-1' }, { id: 'unused-2' }],
    getRepository: () => ({ delete: async (ids: string[]) => { deleted.push(ids); } } as unknown as Repository<CheckoutQuoteRecord>),
  } as unknown as EntityManager;
  const count = await quoteService({ CHECKOUT_QUOTE_RETENTION_DAYS: '7' }).cleanup(manager, new Date());
  assert.equal(count, 2);
  assert.deepEqual(deleted, [['unused-1', 'unused-2']]);
});

test('accepted quote is retained because cleanup query returns no eligible row', async () => {
  let deleteCalled = false;
  const manager = {
    query: async (sql: string) => {
      assert.match(sql, /NOT EXISTS \(SELECT 1 FROM orders/);
      return [];
    },
    getRepository: () => ({ delete: async () => { deleteCalled = true; } }),
  } as unknown as EntityManager;
  assert.equal(await quoteService().cleanup(manager), 0);
  assert.equal(deleteCalled, false);
});

test('quote rate-limit contract scopes requests by IP, session and authenticated user', () => {
  const request = {
    path: '/api/checkout/quote', ip: '127.0.0.1', socket: {},
    headers: { 'x-checkout-session': 'session-1' }, user: { id: 'user-1' },
  } as unknown as Request;
  assert.deepEqual(quoteRateLimitKeys(request), ['ip:127.0.0.1', 'session:session-1', 'user:user-1']);
});
