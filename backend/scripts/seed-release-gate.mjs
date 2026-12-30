import bcrypt from 'bcrypt';
import pg from 'pg';

const { Client } = pg;
const databaseUrl = process.env.DATABASE_URL?.trim();
if (!databaseUrl) throw new Error('DATABASE_URL is required.');
const profile = process.env.SEED_PROFILE ?? 'current';
if (!['current', 'previous'].includes(profile)) {
  throw new Error('SEED_PROFILE must be current or previous.');
}
const password = process.env.RELEASE_GATE_SEED_PASSWORD ?? 'ReleaseGate123!';
const client = new Client({ connectionString: databaseUrl, ssl: false });
await client.connect();
try {
  await client.query('BEGIN');
  const passwordHash = await bcrypt.hash(password, 4);
  await client.query(
    `INSERT INTO users (id, email, full_name, phone, password_hash, role, status)
     VALUES ('10000000-0000-4000-8000-000000000001', 'release-gate@example.test',
       'Release Gate User', '09120000001', $1, 'customer', 'active')
     ON CONFLICT (id) DO NOTHING`,
    [passwordHash],
  );
  await client.query(
    `INSERT INTO products
      (id, slug, sku, title, subtitle, category, category_label, price_toman,
       rating, reviews, pieces, time_label, minutes, difficulty, age_label,
       image_position, stock, reserved_stock, description, dimensions, images, published)
     VALUES (900001, 'release-gate-product', 'RG-900001', 'Release Gate Product',
       '', 'test', 'Test', 100000, 50, 0, 1, '', 1, 'easy', '12+', 'center',
       10, 1, 'Release gate fixture', '1x1', '[]'::jsonb, true)
     ON CONFLICT (id) DO NOTHING`,
  );
  await client.query(
    `INSERT INTO orders
      (id, order_number, gateway_order_id, user_id, status, payment_status,
       payment_method, payment_provider, subtotal_toman, shipping_toman,
       discount_toman, total_toman, amount_rial, recipient_name, phone, email,
       recipient_first_name, recipient_last_name,
       province, city, address, postal_code, unit, shipping_method,
       inventory_reservation_status, reservation_expires_at,
       checkout_idempotency_key, checkout_request_hash)
     VALUES ('20000000-0000-4000-8000-000000000001', 'RG-ORDER-0001',
       'RG-GATEWAY-0001', '10000000-0000-4000-8000-000000000001',
       'pending_payment', 'pending', 'online', 'sep', 100000, 0, 0, 100000,
       1000000, 'Release Gate User', '09120000001', 'release-gate@example.test',
       'Release Gate', 'User',
       'Tehran', 'Tehran', 'Release gate fixture address', '1234567890', '',
       'post', 'reserved', now() + interval '30 minutes',
       '30000000-0000-4000-8000-000000000001', repeat('a', 64))
     ON CONFLICT (id) DO NOTHING`,
  );
  await client.query(
    `INSERT INTO order_items
      (order_id, product_id, sku, title, quantity, unit_price_toman, line_total_toman)
     VALUES ('20000000-0000-4000-8000-000000000001', 900001, 'RG-900001',
       'Release Gate Product', 1, 100000, 100000)
     ON CONFLICT DO NOTHING`,
  );
  await client.query(
    `INSERT INTO inventory_reservations
      (id, order_id, status, reserved_at, expires_at)
     VALUES ('50000000-0000-4000-8000-000000000001',
       '20000000-0000-4000-8000-000000000001', 'reserved', now(),
       now() + interval '30 minutes')
     ON CONFLICT (id) DO NOTHING`,
  );
  await client.query(
    `INSERT INTO inventory_reservation_lines
      (id, reservation_id, order_id, product_id, quantity, status,
       reserved_at, expires_at)
     VALUES ('60000000-0000-4000-8000-000000000001',
       '50000000-0000-4000-8000-000000000001',
       '20000000-0000-4000-8000-000000000001', 900001, 1, 'reserved', now(),
       now() + interval '30 minutes')
     ON CONFLICT (id) DO NOTHING`,
  );
  await client.query(
    `INSERT INTO inventory_movements
      (product_id, order_id, reservation_line_id, type, quantity,
       stock_delta, reserved_delta, reason)
     VALUES (900001, '20000000-0000-4000-8000-000000000001',
       '60000000-0000-4000-8000-000000000001', 'reserve', 1, 0, 1,
       'release_gate_seed')
     ON CONFLICT DO NOTHING`,
  );
  await client.query(
    `INSERT INTO payment_transactions
      (id, order_id, attempt_number, provider, status, amount_rial, error_code)
     VALUES ('40000000-0000-4000-8000-000000000001',
       '20000000-0000-4000-8000-000000000001', 1, 'sep', 'failed', 1000000,
       'RELEASE_GATE_FIXTURE')
     ON CONFLICT (id) DO NOTHING`,
  );
  if (profile === 'previous') {
    await client.query(
      `INSERT INTO sessions (token_hash, user_id, expires_at)
       VALUES ('legacy-release-gate-token',
         '10000000-0000-4000-8000-000000000001', now() + interval '1 day')
       ON CONFLICT DO NOTHING`,
    );
  }
  await client.query('COMMIT');
  process.stdout.write(
    `${JSON.stringify({ event: 'release-gate.seeded', profile, email: 'release-gate@example.test' })}\n`,
  );
} catch (error) {
  await client.query('ROLLBACK');
  throw error;
} finally {
  await client.end();
}
