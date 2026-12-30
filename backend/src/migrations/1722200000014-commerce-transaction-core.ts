import { MigrationInterface, QueryRunner } from 'typeorm';

export class CommerceTransactionCore1722200000014
  implements MigrationInterface
{
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DO $$ BEGIN
        CREATE TYPE inventory_movement_type AS ENUM (
          'reserve', 'release', 'commit', 'return', 'admin_adjustment'
        );
      EXCEPTION WHEN duplicate_object THEN NULL; END $$;

      ALTER TABLE products
        ADD CONSTRAINT chk_products_stock_nonnegative CHECK (stock >= 0),
        ADD CONSTRAINT chk_products_reserved_stock_nonnegative CHECK (reserved_stock >= 0),
        ADD CONSTRAINT chk_products_reserved_not_above_stock CHECK (reserved_stock <= stock);

      ALTER TABLE coupons
        ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

      ALTER TABLE orders
        ADD COLUMN IF NOT EXISTS coupon_title varchar,
        ADD COLUMN IF NOT EXISTS recipient_first_name varchar,
        ADD COLUMN IF NOT EXISTS recipient_last_name varchar,
        ADD COLUMN IF NOT EXISTS checkout_request_hash char(64);

      UPDATE orders
      SET coupon_title = coupons.title
      FROM coupons
      WHERE orders.coupon_code = coupons.code
        AND orders.coupon_title IS NULL;
      UPDATE orders
      SET recipient_first_name = recipient_name,
          recipient_last_name = '',
          -- The pre-Task-24 canonical request cannot be recovered from legacy rows.
          -- A sentinel deliberately makes a reused legacy key conflict instead of
          -- replaying an order for an unverifiable payload.
          checkout_request_hash = repeat('0', 64)
      WHERE recipient_first_name IS NULL
         OR recipient_last_name IS NULL
         OR checkout_request_hash IS NULL;
      ALTER TABLE orders
        ALTER COLUMN recipient_first_name SET NOT NULL,
        ALTER COLUMN recipient_last_name SET NOT NULL,
        ALTER COLUMN checkout_request_hash SET NOT NULL;
      ALTER TABLE orders
        ADD CONSTRAINT chk_orders_checkout_request_hash
        CHECK (checkout_request_hash ~ '^[0-9a-f]{64}$');

      CREATE TABLE inventory_reservations (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        order_id uuid NOT NULL UNIQUE REFERENCES orders(id) ON DELETE RESTRICT,
        status inventory_reservation_status NOT NULL,
        reserved_at timestamptz NOT NULL,
        expires_at timestamptz NOT NULL,
        committed_at timestamptz,
        released_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT chk_inventory_reservation_terminal_time CHECK (
          (status = 'reserved' AND committed_at IS NULL AND released_at IS NULL)
          OR (status = 'committed' AND committed_at IS NOT NULL AND released_at IS NULL)
          OR (status = 'released' AND committed_at IS NULL AND released_at IS NOT NULL)
        )
      );

      CREATE TABLE inventory_reservation_lines (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        reservation_id uuid NOT NULL REFERENCES inventory_reservations(id) ON DELETE RESTRICT,
        order_id uuid NOT NULL REFERENCES orders(id) ON DELETE RESTRICT,
        product_id integer NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
        quantity integer NOT NULL CHECK (quantity > 0),
        status inventory_reservation_status NOT NULL,
        reserved_at timestamptz NOT NULL,
        expires_at timestamptz NOT NULL,
        committed_at timestamptz,
        released_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT uq_inventory_reservation_line_order_product UNIQUE (order_id, product_id),
        CONSTRAINT chk_inventory_reservation_line_terminal_time CHECK (
          (status = 'reserved' AND committed_at IS NULL AND released_at IS NULL)
          OR (status = 'committed' AND committed_at IS NOT NULL AND released_at IS NULL)
          OR (status = 'released' AND committed_at IS NULL AND released_at IS NOT NULL)
        )
      );
      CREATE INDEX idx_inventory_reservation_lines_reconciliation
        ON inventory_reservation_lines (product_id, status);
      CREATE INDEX idx_inventory_reservation_lines_expiry
        ON inventory_reservation_lines (expires_at)
        WHERE status = 'reserved';

      CREATE TABLE inventory_movements (
        id bigserial PRIMARY KEY,
        product_id integer NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
        order_id uuid REFERENCES orders(id) ON DELETE RESTRICT,
        reservation_line_id uuid REFERENCES inventory_reservation_lines(id) ON DELETE RESTRICT,
        type inventory_movement_type NOT NULL,
        quantity integer NOT NULL CHECK (quantity > 0),
        stock_delta integer NOT NULL,
        reserved_delta integer NOT NULL,
        actor_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
        reason varchar,
        created_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT chk_inventory_movement_deltas CHECK (
          (type = 'reserve' AND stock_delta = 0 AND reserved_delta = quantity)
          OR (type = 'release' AND stock_delta = 0 AND reserved_delta = -quantity)
          OR (type = 'commit' AND stock_delta = -quantity AND reserved_delta = -quantity)
          OR (type = 'return' AND stock_delta = quantity AND reserved_delta = 0)
          OR (type = 'admin_adjustment' AND reserved_delta = 0 AND stock_delta <> 0)
        )
      );
      CREATE UNIQUE INDEX uq_inventory_movement_line_transition
        ON inventory_movements (reservation_line_id, type)
        WHERE reservation_line_id IS NOT NULL
          AND type IN ('reserve', 'release', 'commit');
      CREATE INDEX idx_inventory_movements_product_created
        ON inventory_movements (product_id, created_at, id);
      CREATE INDEX idx_inventory_movements_order
        ON inventory_movements (order_id, created_at, id)
        WHERE order_id IS NOT NULL;

      CREATE TABLE checkout_idempotency_records (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
        idempotency_key varchar NOT NULL,
        request_hash char(64) NOT NULL CHECK (request_hash ~ '^[0-9a-f]{64}$'),
        order_id uuid UNIQUE REFERENCES orders(id) ON DELETE RESTRICT,
        status_code integer,
        response_snapshot jsonb,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT uq_checkout_idempotency_user_key UNIQUE (user_id, idempotency_key),
        CONSTRAINT chk_checkout_idempotency_result CHECK (
          (status_code IS NULL AND response_snapshot IS NULL AND order_id IS NULL)
          OR (status_code BETWEEN 200 AND 599 AND response_snapshot IS NOT NULL AND order_id IS NOT NULL)
        )
      );

      INSERT INTO inventory_reservations (
        order_id, status, reserved_at, expires_at, committed_at, released_at, created_at
      )
      SELECT
        id,
        inventory_reservation_status,
        created_at,
        COALESCE(reservation_expires_at, created_at),
        CASE WHEN inventory_reservation_status = 'committed' THEN COALESCE(reservation_committed_at, paid_at, updated_at) END,
        CASE WHEN inventory_reservation_status = 'released' THEN COALESCE(reservation_released_at, canceled_at, expired_at, updated_at) END,
        created_at
      FROM orders;

      INSERT INTO inventory_reservation_lines (
        reservation_id, order_id, product_id, quantity, status,
        reserved_at, expires_at, committed_at, released_at, created_at
      )
      SELECT
        reservation.id,
        items.order_id,
        items.product_id,
        SUM(items.quantity)::integer,
        reservation.status,
        reservation.reserved_at,
        reservation.expires_at,
        reservation.committed_at,
        reservation.released_at,
        reservation.created_at
      FROM inventory_reservations reservation
      INNER JOIN order_items items ON items.order_id = reservation.order_id
      GROUP BY reservation.id, items.order_id, items.product_id;

      INSERT INTO inventory_movements (
        product_id, order_id, reservation_line_id, type,
        quantity, stock_delta, reserved_delta, reason, created_at
      )
      SELECT product_id, order_id, id, 'reserve', quantity, 0, quantity,
             'migration_backfill', reserved_at
      FROM inventory_reservation_lines;
      INSERT INTO inventory_movements (
        product_id, order_id, reservation_line_id, type,
        quantity, stock_delta, reserved_delta, reason, created_at
      )
      SELECT product_id, order_id, id, 'commit', quantity, -quantity, -quantity,
             'migration_backfill', committed_at
      FROM inventory_reservation_lines
      WHERE status = 'committed';
      INSERT INTO inventory_movements (
        product_id, order_id, reservation_line_id, type,
        quantity, stock_delta, reserved_delta, reason, created_at
      )
      SELECT product_id, order_id, id, 'release', quantity, 0, -quantity,
             'migration_backfill', released_at
      FROM inventory_reservation_lines
      WHERE status = 'released';

      INSERT INTO checkout_idempotency_records (
        user_id, idempotency_key, request_hash, order_id, status_code,
        response_snapshot, created_at, updated_at
      )
      SELECT
        user_id,
        checkout_idempotency_key,
        checkout_request_hash,
        id,
        201,
        jsonb_build_object(
          'orderId', id,
          'orderNumber', order_number,
          'status', status,
          'checkoutRequestHash', checkout_request_hash
        ),
        created_at,
        updated_at
      FROM orders
      WHERE checkout_idempotency_key IS NOT NULL
      ON CONFLICT (user_id, idempotency_key) DO NOTHING;

      DO $$
      DECLARE mismatch_count integer;
      BEGIN
        SELECT COUNT(*) INTO mismatch_count
        FROM products product
        LEFT JOIN (
          SELECT product_id, SUM(quantity)::integer AS derived_reserved_stock
          FROM inventory_reservation_lines
          WHERE status = 'reserved'
          GROUP BY product_id
        ) ledger ON ledger.product_id = product.id
        WHERE product.reserved_stock <> COALESCE(ledger.derived_reserved_stock, 0);
        IF mismatch_count > 0 THEN
          RAISE EXCEPTION 'Inventory ledger backfill does not match products.reserved_stock for % product(s)', mismatch_count;
        END IF;
      END $$;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP TABLE IF EXISTS checkout_idempotency_records;
      DROP TABLE IF EXISTS inventory_movements;
      DROP TABLE IF EXISTS inventory_reservation_lines;
      DROP TABLE IF EXISTS inventory_reservations;
      ALTER TABLE orders
        DROP CONSTRAINT IF EXISTS chk_orders_checkout_request_hash,
        DROP COLUMN IF EXISTS checkout_request_hash,
        DROP COLUMN IF EXISTS recipient_last_name,
        DROP COLUMN IF EXISTS recipient_first_name,
        DROP COLUMN IF EXISTS coupon_title;
      ALTER TABLE coupons DROP COLUMN IF EXISTS updated_at;
      ALTER TABLE products
        DROP CONSTRAINT IF EXISTS chk_products_reserved_not_above_stock,
        DROP CONSTRAINT IF EXISTS chk_products_reserved_stock_nonnegative,
        DROP CONSTRAINT IF EXISTS chk_products_stock_nonnegative;
      DROP TYPE IF EXISTS inventory_movement_type;
    `);
  }
}
