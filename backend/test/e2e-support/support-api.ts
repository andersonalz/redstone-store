import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';

export const E2E_PRODUCT_SLUG = 'e2e-mechanical-train';
export const E2E_COUPON_CODE = 'E2E10';

export interface QueryAdapter {
  query<T extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    parameters?: unknown[],
  ): Promise<{ rows: T[] }>;
  /** Execute an atomic multi-statement batch when the driver supports it. */
  batch?(sql: string): Promise<unknown>;
}

type MutationRequest = {
  action?: 'price' | 'stock' | 'expire_reservation';
  productId?: number;
  value?: number;
  email?: string;
};

export function createE2eSupportServer(
  database: QueryAdapter,
  port = Number(process.env.E2E_SUPPORT_PORT ?? 3103),
) {
  const supportKey =
    process.env.E2E_SUPPORT_KEY ?? 'redstone-e2e-support-key';
  return createServer(async (request, response) => {
    try {
      const url = new URL(
        request.url ?? '/',
        `http://${request.headers.host ?? '127.0.0.1'}`,
      );
      if (request.method === 'GET' && url.pathname === '/health') {
        return json(response, 200, { ok: true, runId: process.env.E2E_RUN_ID ?? null });
      }
      if (request.headers['x-e2e-support-key'] !== supportKey) {
        return json(response, 404, { error: 'Not found' });
      }
      if (request.method === 'POST' && url.pathname === '/e2e/reset') {
        return json(response, 200, await reset(database));
      }
      if (request.method === 'GET' && url.pathname === '/e2e/state') {
        return json(
          response,
          200,
          await financialState(database, url.searchParams.get('email') ?? ''),
        );
      }
      if (request.method === 'POST' && url.pathname === '/e2e/mutate') {
        return json(
          response,
          200,
          await mutate(database, await body<MutationRequest>(request)),
        );
      }
      return json(response, 404, { error: 'Not found' });
    } catch (error: unknown) {
      return json(response, 500, {
        error: error instanceof Error ? error.message : 'E2E support failure',
      });
    }
  }).listen(port, '0.0.0.0');
}

async function reset(database: QueryAdapter) {
  // Reset every commerce/payment table explicitly. Relying on TRUNCATE CASCADE
  // made the E2E state sensitive to schema changes and could leave newer Task
  // 24/25 tables behind. One database call keeps reset + seed atomic.
  const resetSql = `
    BEGIN;
    TRUNCATE TABLE
      checkout_quotes,
      outbox_events,
      financial_reviews,
      payment_callback_inbox,
      payment_intents,
      inventory_integrity_jobs,
      checkout_idempotency_records,
      inventory_movements,
      inventory_reservation_lines,
      inventory_reservations,
      payment_callback_events,
      payment_transactions,
      coupon_reservations,
      return_requests,
      audit_logs,
      order_items,
      orders,
      coupons,
      products,
      sessions,
      users,
      site_settings
    RESTART IDENTITY CASCADE;

    INSERT INTO site_settings (key, value) VALUES
      ('shipping_post_toman', '120000'),
      ('shipping_tipax_toman', '165000'),
      ('shipping_post_enabled', 'true'),
      ('shipping_tipax_enabled', 'true'),
      ('free_shipping_threshold_toman', '2000000'),
      ('checkout_reservation_minutes', '20');

    INSERT INTO products (
      slug, sku, title, subtitle, category, category_label, price_toman,
      compare_at_price_toman, rating, reviews, pieces, time_label, minutes,
      difficulty, age_label, badge, image_position, mechanical, stock,
      reserved_stock, description, dimensions, images, published
    ) VALUES
      (
        '${E2E_PRODUCT_SLUG}', 'E2E-TRAIN-001', 'قطار مکانیکی تست',
        'محصول واقعی سناریوی E2E', 'mechanical', 'مکانیکی', 500000,
        550000, 49, 12, 120, '۲ ساعت', 120, 'متوسط', '۱۲+', 'E2E',
        'center', true, 5, 0, 'محصول ایزوله برای اثبات چرخه خرید مرورگر',
        '25x10', '[]'::jsonb, true
      ),
      (
        'e2e-wooden-plane', 'E2E-PLANE-002', 'هواپیمای چوبی تست',
        'محصول دوم برای اثبات حفظ اقلام جدید سبد', 'mechanical', 'مکانیکی',
        350000, NULL, 48, 5, 80, '۱ ساعت', 60, 'آسان', '۸+', 'E2E',
        'center', true, 8, 0, 'محصول دوم ایزوله E2E', '20x8',
        '[]'::jsonb, true
      );

    INSERT INTO coupons (
      code, title, kind, value, min_order_toman, max_discount_toman,
      usage_limit, usage_count, active
    ) VALUES ('${E2E_COUPON_CODE}', 'E2E 10%', 'percent', 10, 0, 100000, 100, 0, true);
    COMMIT;
  `;
  if (database.batch) {
    await database.batch(resetSql);
  } else {
    // PostgreSQL's native driver accepts this transaction as one simple-query
    // batch. Drivers that use prepared statements (notably PGlite) provide the
    // batch adapter above so the same atomic reset remains supported there.
    await database.query(resetSql);
  }

  const products = await database.query<{
    id: number;
    slug: string;
    stock: number;
    price_toman: number;
  }>(
    `SELECT id, slug, stock, price_toman
     FROM products
     WHERE slug IN ($1, $2)
     ORDER BY CASE WHEN slug = $1 THEN 0 ELSE 1 END`,
    [E2E_PRODUCT_SLUG, 'e2e-wooden-plane'],
  );
  const coupon = await database.query<{ code: string }>(
    'SELECT code FROM coupons WHERE code = $1',
    [E2E_COUPON_CODE],
  );
  if (products.rows.length !== 2 || coupon.rows.length !== 1) {
    throw new Error('E2E reset did not commit the expected products and coupon');
  }
  return {
    product: products.rows[0],
    secondProduct: products.rows[1],
    couponCode: E2E_COUPON_CODE,
  };
}

async function mutate(database: QueryAdapter, input: MutationRequest) {
  if (
    (input.action === 'price' || input.action === 'stock') &&
    Number.isSafeInteger(input.productId) &&
    Number.isSafeInteger(input.value) &&
    Number(input.value) >= 0
  ) {
    const column = input.action === 'price' ? 'price_toman' : 'stock';
    const result = await database.query(
      `UPDATE products SET ${column} = $1, updated_at = now() WHERE id = $2 RETURNING id`,
      [input.value, input.productId],
    );
    if (result.rows.length !== 1) {
      throw new Error(`E2E product not found: id=${String(input.productId)}`);
    }
    return { ok: true };
  }
  if (input.action === 'expire_reservation' && input.email) {
    const result = await database.query(
      `UPDATE orders SET reservation_expires_at = now() - interval '1 minute'
       WHERE id = (
         SELECT orders.id FROM orders
         JOIN users ON users.id = orders.user_id
         WHERE lower(users.email) = lower($1)
         ORDER BY orders.created_at DESC LIMIT 1
       ) RETURNING id`,
      [input.email],
    );
    if (result.rows.length !== 1) {
      throw new Error(`E2E order not found for email=${input.email}`);
    }
    return { ok: true };
  }
  throw new Error('Invalid E2E mutation');
}

async function financialState(database: QueryAdapter, email: string) {
  const users = await database.query<{ id: string }>(
    'SELECT id FROM users WHERE lower(email) = lower($1)',
    [email],
  );
  const userId = users.rows[0]?.id ?? null;
  const orders = userId
    ? await database.query<{
        id: string;
        order_number: string;
        status: string;
        payment_status: string;
        inventory_reservation_status: string;
      }>(
        `SELECT id, order_number, status::text, payment_status::text,
                inventory_reservation_status::text
         FROM orders WHERE user_id = $1 ORDER BY created_at DESC`,
        [userId],
      )
    : { rows: [] };
  const orderIds = orders.rows.map((order) => order.id);
  const attempts = orderIds.length
    ? await database.query<{ status: string; attempt_number: number }>(
        `SELECT status::text, attempt_number FROM payment_transactions
         WHERE order_id = ANY($1::uuid[]) ORDER BY attempt_number`,
        [orderIds],
      )
    : { rows: [] };
  const callbacks = orderIds.length
    ? await database.query<{ duplicate: boolean }>(
        `SELECT callback.duplicate FROM payment_callback_events callback
         JOIN payment_transactions payment
           ON payment.id = callback.payment_transaction_id
         WHERE payment.order_id = ANY($1::uuid[])`,
        [orderIds],
      )
    : { rows: [] };
  const couponReservations = orderIds.length
    ? await database.query<{ status: string }>(
        `SELECT status::text FROM coupon_reservations
         WHERE order_id = ANY($1::uuid[]) ORDER BY created_at`,
        [orderIds],
      )
    : { rows: [] };
  // Each scenario starts from a clean database and Playwright uses one worker.
  // Include system-authored lifecycle events too: expiry and reservation
  // release intentionally use a NULL actor_user_id.
  const audit = await database.query<{ action: string }>(
    'SELECT action FROM audit_logs ORDER BY id',
  );
  const product = await database.query<{
    stock: number;
    reserved_stock: number;
    price_toman: number;
  }>('SELECT stock, reserved_stock, price_toman FROM products WHERE slug = $1', [
    E2E_PRODUCT_SLUG,
  ]);
  const coupon = await database.query<{ usage_count: number }>(
    'SELECT usage_count FROM coupons WHERE code = $1',
    [E2E_COUPON_CODE],
  );
  const latest = orders.rows[0] ?? null;
  return {
    orderCount: orders.rows.length,
    paymentAttemptCount: attempts.rows.length,
    orderStatus: latest?.status ?? null,
    paymentStatus: latest?.payment_status ?? null,
    inventoryReservationStatus:
      latest?.inventory_reservation_status ?? null,
    orderNumber: latest?.order_number ?? null,
    orderId: latest?.id ?? null,
    latestAttemptStatus: attempts.rows.at(-1)?.status ?? null,
    stock: product.rows[0]?.stock ?? null,
    reservedStock: product.rows[0]?.reserved_stock ?? null,
    priceToman: product.rows[0]?.price_toman ?? null,
    couponUsage: coupon.rows[0]?.usage_count ?? null,
    couponReservationStatuses: couponReservations.rows.map((row) => row.status),
    auditEvents: audit.rows.map((row) => row.action),
    callbackEventCount: callbacks.rows.length,
    duplicateCallbackCount: callbacks.rows.filter((row) => row.duplicate).length,
  };
}

async function body<T>(request: IncomingMessage): Promise<T> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const value = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += value.length;
    if (size > 64 * 1024) throw new Error('Request body is too large');
    chunks.push(value);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') as T;
}

function json(response: ServerResponse, status: number, value: unknown) {
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  response.end(JSON.stringify(value));
}
