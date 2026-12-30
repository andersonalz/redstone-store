import { MigrationInterface, QueryRunner } from 'typeorm';

export class ProductionV1DomainContract1722200000007 implements MigrationInterface {
  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      DO $$ BEGIN CREATE TYPE order_status AS ENUM ('pending_payment','paid','processing','shipped','delivered','canceled','expired','refund_pending','refunded'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
      DO $$ BEGIN CREATE TYPE order_payment_status AS ENUM ('pending','paid','failed','canceled','refund_pending','refunded'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
      DO $$ BEGIN CREATE TYPE payment_attempt_status AS ENUM ('initiated','token_received','redirected','callback_received','verifying','succeeded','failed','canceled','expired'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
      DO $$ BEGIN CREATE TYPE inventory_reservation_status AS ENUM ('reserved','committed','released'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
      DO $$ BEGIN CREATE TYPE coupon_reservation_status AS ENUM ('reserved','consumed','released'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
      DO $$ BEGIN CREATE TYPE return_status AS ENUM ('requested','approved','rejected','received','refund_pending','refunded','refund_failed','canceled'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
      ALTER TABLE orders ADD COLUMN IF NOT EXISTS payment_status order_payment_status;
      ALTER TABLE orders ADD COLUMN IF NOT EXISTS inventory_reservation_status inventory_reservation_status;
      ALTER TABLE orders ADD COLUMN IF NOT EXISTS reservation_committed_at timestamptz;
      ALTER TABLE orders ADD COLUMN IF NOT EXISTS reservation_released_at timestamptz;
      ALTER TABLE orders ADD COLUMN IF NOT EXISTS checkout_idempotency_key varchar;
      ALTER TABLE orders ADD COLUMN IF NOT EXISTS canceled_at timestamptz;
      ALTER TABLE orders ADD COLUMN IF NOT EXISTS expired_at timestamptz;
      UPDATE orders SET status = CASE status WHEN 'awaiting_payment' THEN 'pending_payment' WHEN 'awaiting_transfer' THEN 'pending_payment' WHEN 'verification_pending' THEN 'pending_payment' WHEN 'cancelled' THEN 'canceled' ELSE status END;
      UPDATE orders SET status = 'pending_payment' WHERE status NOT IN ('pending_payment','paid','processing','shipped','delivered','canceled','expired','refund_pending','refunded');
      ALTER TABLE orders ALTER COLUMN status TYPE order_status USING status::order_status;
      UPDATE orders SET payment_status = CASE status WHEN 'paid' THEN 'paid'::order_payment_status WHEN 'refund_pending' THEN 'refund_pending'::order_payment_status WHEN 'refunded' THEN 'refunded'::order_payment_status WHEN 'canceled' THEN 'canceled'::order_payment_status ELSE 'pending'::order_payment_status END WHERE payment_status IS NULL;
      ALTER TABLE orders ALTER COLUMN payment_status SET NOT NULL; ALTER TABLE orders ALTER COLUMN payment_status SET DEFAULT 'pending';
      UPDATE orders SET inventory_reservation_status = CASE WHEN paid_at IS NOT NULL THEN 'committed'::inventory_reservation_status WHEN reservation_expires_at IS NOT NULL AND reservation_expires_at < now() THEN 'released'::inventory_reservation_status ELSE 'reserved'::inventory_reservation_status END WHERE inventory_reservation_status IS NULL;
      ALTER TABLE orders ALTER COLUMN inventory_reservation_status SET NOT NULL; ALTER TABLE orders ALTER COLUMN inventory_reservation_status SET DEFAULT 'reserved';
      ALTER TABLE orders ALTER COLUMN subtotal_toman TYPE bigint USING subtotal_toman::bigint; ALTER TABLE orders ALTER COLUMN shipping_toman TYPE bigint USING shipping_toman::bigint; ALTER TABLE orders ALTER COLUMN discount_toman TYPE bigint USING discount_toman::bigint; ALTER TABLE orders ALTER COLUMN total_toman TYPE bigint USING total_toman::bigint; ALTER TABLE orders ALTER COLUMN amount_rial TYPE bigint USING amount_rial::bigint;
      ALTER TABLE order_items ALTER COLUMN unit_price_toman TYPE bigint USING unit_price_toman::bigint; ALTER TABLE order_items ALTER COLUMN line_total_toman TYPE bigint USING line_total_toman::bigint;
      CREATE UNIQUE INDEX IF NOT EXISTS uq_orders_user_checkout_idempotency_key ON orders (user_id, checkout_idempotency_key) WHERE checkout_idempotency_key IS NOT NULL;
      CREATE TABLE IF NOT EXISTS payment_transactions (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), order_id uuid NOT NULL REFERENCES orders(id) ON DELETE CASCADE, attempt_number integer NOT NULL, provider varchar NOT NULL, status payment_attempt_status NOT NULL DEFAULT 'initiated', amount_rial bigint NOT NULL, gateway_token varchar, authority varchar, reference_number varchar, rrn varchar, trace_number varchar, response_code varchar, error_code varchar, error_message text, callback_received_at timestamptz, verified_at timestamptz, paid_at timestamptz, failed_at timestamptz, canceled_at timestamptz, gateway_request jsonb, gateway_response jsonb, callback_payload jsonb, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), CONSTRAINT uq_payment_transactions_order_attempt UNIQUE (order_id, attempt_number));
      CREATE UNIQUE INDEX IF NOT EXISTS uq_payment_transactions_provider_gateway_token ON payment_transactions (provider, gateway_token) WHERE gateway_token IS NOT NULL;
      CREATE UNIQUE INDEX IF NOT EXISTS uq_payment_transactions_provider_reference_number ON payment_transactions (provider, reference_number) WHERE reference_number IS NOT NULL;
      CREATE TABLE IF NOT EXISTS coupon_reservations (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), coupon_id varchar NOT NULL REFERENCES coupons(code), order_id uuid NOT NULL UNIQUE REFERENCES orders(id) ON DELETE CASCADE, user_id uuid NOT NULL REFERENCES users(id), status coupon_reservation_status NOT NULL DEFAULT 'reserved', discount_toman bigint NOT NULL, expires_at timestamptz NOT NULL, consumed_at timestamptz, released_at timestamptz, created_at timestamptz NOT NULL DEFAULT now());
      UPDATE return_requests SET status = CASE status WHEN 'submitted' THEN 'requested' WHEN 'cancelled' THEN 'canceled' ELSE status END;
      UPDATE return_requests SET status = 'requested' WHERE status NOT IN ('requested','approved','rejected','received','refund_pending','refunded','refund_failed','canceled');
      ALTER TABLE return_requests ALTER COLUMN status DROP DEFAULT;
      ALTER TABLE return_requests ALTER COLUMN status TYPE return_status USING status::return_status; ALTER TABLE return_requests ALTER COLUMN status SET DEFAULT 'requested';
    `);
  }
  public async down(q: QueryRunner): Promise<void> {
    await q.query(`
      DROP TABLE IF EXISTS coupon_reservations; DROP TABLE IF EXISTS payment_transactions; DROP INDEX IF EXISTS uq_orders_user_checkout_idempotency_key;
      ALTER TABLE return_requests ALTER COLUMN status DROP DEFAULT; ALTER TABLE orders ALTER COLUMN status DROP DEFAULT; ALTER TABLE orders ALTER COLUMN payment_status DROP DEFAULT; ALTER TABLE orders ALTER COLUMN inventory_reservation_status DROP DEFAULT;
      ALTER TABLE return_requests ALTER COLUMN status TYPE varchar USING status::text; ALTER TABLE orders ALTER COLUMN status TYPE varchar USING status::text; ALTER TABLE orders ALTER COLUMN payment_status TYPE varchar USING payment_status::text; ALTER TABLE orders ALTER COLUMN inventory_reservation_status TYPE varchar USING inventory_reservation_status::text;
      DO $$ BEGIN IF EXISTS (SELECT 1 FROM orders WHERE subtotal_toman > 2147483647 OR shipping_toman > 2147483647 OR discount_toman > 2147483647 OR total_toman > 2147483647 OR amount_rial > 2147483647) OR EXISTS (SELECT 1 FROM order_items WHERE unit_price_toman > 2147483647 OR line_total_toman > 2147483647) THEN RAISE EXCEPTION 'Cannot rollback monetary columns: a value exceeds PostgreSQL integer range'; END IF; END $$;
      ALTER TABLE orders ALTER COLUMN subtotal_toman TYPE integer USING subtotal_toman::integer; ALTER TABLE orders ALTER COLUMN shipping_toman TYPE integer USING shipping_toman::integer; ALTER TABLE orders ALTER COLUMN discount_toman TYPE integer USING discount_toman::integer; ALTER TABLE orders ALTER COLUMN total_toman TYPE integer USING total_toman::integer; ALTER TABLE orders ALTER COLUMN amount_rial TYPE integer USING amount_rial::integer; ALTER TABLE order_items ALTER COLUMN unit_price_toman TYPE integer USING unit_price_toman::integer; ALTER TABLE order_items ALTER COLUMN line_total_toman TYPE integer USING line_total_toman::integer;
      ALTER TABLE orders DROP COLUMN IF EXISTS payment_status, DROP COLUMN IF EXISTS inventory_reservation_status, DROP COLUMN IF EXISTS reservation_committed_at, DROP COLUMN IF EXISTS reservation_released_at, DROP COLUMN IF EXISTS checkout_idempotency_key, DROP COLUMN IF EXISTS canceled_at, DROP COLUMN IF EXISTS expired_at;
      DROP TYPE IF EXISTS return_status; DROP TYPE IF EXISTS coupon_reservation_status; DROP TYPE IF EXISTS inventory_reservation_status; DROP TYPE IF EXISTS payment_attempt_status; DROP TYPE IF EXISTS order_payment_status; DROP TYPE IF EXISTS order_status;
    `);
  }
}
