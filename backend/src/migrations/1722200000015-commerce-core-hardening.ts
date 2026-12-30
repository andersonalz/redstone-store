import { MigrationInterface, QueryRunner } from 'typeorm';

export class CommerceCoreHardening1722200000015
  implements MigrationInterface
{
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      SET lock_timeout = '5s';

      DO $$
      DECLARE
        invalid_stock integer;
        terminal_conflicts integer;
        quantity_mismatches integer;
        orphan_movements integer;
        header_mismatches integer;
        order_status_mismatches integer;
      BEGIN
        SELECT COUNT(*) INTO invalid_stock
        FROM products
        WHERE stock < 0 OR reserved_stock < 0 OR reserved_stock > stock;

        SELECT COUNT(*) INTO terminal_conflicts
        FROM inventory_movements
        WHERE type IN ('commit', 'release') AND reservation_line_id IS NOT NULL
        GROUP BY reservation_line_id
        HAVING COUNT(*) > 1
        LIMIT 1;
        terminal_conflicts := COALESCE(terminal_conflicts, 0);

        SELECT COUNT(*) INTO quantity_mismatches
        FROM (
          SELECT item.order_id, item.product_id
          FROM (
            SELECT order_id, product_id, SUM(quantity)::integer quantity
            FROM order_items GROUP BY order_id, product_id
          ) item
          FULL JOIN inventory_reservation_lines line
            ON line.order_id = item.order_id AND line.product_id = item.product_id
          WHERE item.order_id IS NULL
             OR line.order_id IS NULL
             OR item.quantity <> line.quantity
        ) mismatch;

        SELECT COUNT(*) INTO orphan_movements
        FROM inventory_movements movement
        LEFT JOIN inventory_reservation_lines line
          ON line.id = movement.reservation_line_id
        WHERE movement.type IN ('reserve', 'commit', 'release')
          AND (
            line.id IS NULL
            OR movement.order_id IS DISTINCT FROM line.order_id
            OR movement.product_id IS DISTINCT FROM line.product_id
          );

        SELECT COUNT(*) INTO header_mismatches
        FROM (
          SELECT reservation.id
          FROM inventory_reservations reservation
          LEFT JOIN inventory_reservation_lines line
            ON line.reservation_id = reservation.id
          GROUP BY reservation.id, reservation.status
          HAVING COUNT(line.id) = 0
             OR COUNT(*) FILTER (WHERE line.status <> reservation.status) > 0
        ) mismatch;

        SELECT COUNT(*) INTO order_status_mismatches
        FROM orders order_row
        JOIN inventory_reservations reservation
          ON reservation.order_id = order_row.id
        WHERE (order_row.status = 'pending_payment' AND reservation.status <> 'reserved')
           OR (order_row.status IN ('paid','processing','shipped','delivered','refund_pending','refunded') AND reservation.status <> 'committed')
           OR (order_row.status IN ('canceled','expired') AND reservation.status <> 'released');

        IF invalid_stock > 0 OR terminal_conflicts > 0 OR
           quantity_mismatches > 0 OR orphan_movements > 0 OR
           header_mismatches > 0 OR order_status_mismatches > 0 THEN
          RAISE EXCEPTION
            'Commerce hardening preflight failed: invalid_stock=%, terminal_conflicts=%, quantity_mismatches=%, orphan_movements=%, header_mismatches=%, order_status_mismatches=%',
            invalid_stock, terminal_conflicts, quantity_mismatches,
            orphan_movements, header_mismatches, order_status_mismatches;
        END IF;
      END $$;

      DO $$
      DECLARE
        product_count bigint;
        order_count bigint;
        order_item_count bigint;
        reservation_count bigint;
        reservation_line_count bigint;
        movement_count bigint;
        reserved_quantity bigint;
        committed_quantity bigint;
        released_quantity bigint;
      BEGIN
        SELECT COUNT(*) INTO product_count FROM products;
        SELECT COUNT(*) INTO order_count FROM orders;
        SELECT COUNT(*) INTO order_item_count FROM order_items;
        SELECT COUNT(*) INTO reservation_count FROM inventory_reservations;
        SELECT COUNT(*) INTO reservation_line_count FROM inventory_reservation_lines;
        SELECT COUNT(*) INTO movement_count FROM inventory_movements;
        SELECT COALESCE(SUM(quantity), 0) INTO reserved_quantity FROM inventory_reservation_lines WHERE status = 'reserved';
        SELECT COALESCE(SUM(quantity), 0) INTO committed_quantity FROM inventory_reservation_lines WHERE status = 'committed';
        SELECT COALESCE(SUM(quantity), 0) INTO released_quantity FROM inventory_reservation_lines WHERE status = 'released';
        RAISE NOTICE 'commerce_hardening_before products=% orders=% order_items=% reservations=% lines=% movements=% reserved=% committed=% released=%',
          product_count, order_count, order_item_count, reservation_count,
          reservation_line_count, movement_count, reserved_quantity,
          committed_quantity, released_quantity;
      END $$;

      CREATE TABLE checkout_quotes (
        id uuid PRIMARY KEY,
        quote_hash char(64) NOT NULL CHECK (quote_hash ~ '^[0-9a-f]{64}$'),
        request_hash char(64) NOT NULL CHECK (request_hash ~ '^[0-9a-f]{64}$'),
        request_snapshot jsonb NOT NULL,
        response_snapshot jsonb NOT NULL,
        expires_at timestamptz NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX idx_checkout_quotes_quote_hash ON checkout_quotes (quote_hash);
      CREATE INDEX idx_checkout_quotes_expires_at ON checkout_quotes (expires_at);

      ALTER TABLE orders
        ADD COLUMN accepted_quote_id uuid,
        ADD COLUMN accepted_quote_hash char(64),
        ADD CONSTRAINT fk_orders_accepted_quote
          FOREIGN KEY (accepted_quote_id) REFERENCES checkout_quotes(id) ON DELETE RESTRICT,
        ADD CONSTRAINT chk_orders_accepted_quote_pair CHECK (
          (accepted_quote_id IS NULL AND accepted_quote_hash IS NULL)
          OR
          (accepted_quote_id IS NOT NULL AND accepted_quote_hash ~ '^[0-9a-f]{64}$')
        );

      DO $$
      DECLARE movement_count bigint;
      BEGIN
        SELECT COUNT(*) INTO movement_count FROM inventory_movements;
        IF movement_count > 100000 AND (
          to_regclass('public.ux_inventory_movement_terminal_transition') IS NULL
          OR to_regclass('public.ux_inventory_movement_reserve') IS NULL
        ) THEN
          RAISE EXCEPTION
            'Large inventory_movements table (% rows) requires pnpm run migration:commerce-indexes before Migration Apply',
            movement_count;
        END IF;
      END $$;

      CREATE UNIQUE INDEX IF NOT EXISTS ux_inventory_movement_terminal_transition
        ON inventory_movements (reservation_line_id)
        WHERE reservation_line_id IS NOT NULL AND type IN ('commit', 'release');
      CREATE UNIQUE INDEX IF NOT EXISTS ux_inventory_movement_reserve
        ON inventory_movements (reservation_line_id)
        WHERE reservation_line_id IS NOT NULL AND type = 'reserve';

      CREATE OR REPLACE FUNCTION prevent_order_snapshot_mutation()
      RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF ROW(
          NEW.order_number, NEW.gateway_order_id, NEW.user_id,
          NEW.payment_method, NEW.payment_provider,
          NEW.subtotal_toman, NEW.shipping_toman, NEW.discount_toman,
          NEW.coupon_code, NEW.coupon_title, NEW.total_toman, NEW.amount_rial,
          NEW.recipient_name, NEW.recipient_first_name, NEW.recipient_last_name,
          NEW.phone, NEW.email, NEW.province, NEW.city, NEW.address,
          NEW.postal_code, NEW.unit, NEW.shipping_method,
          NEW.checkout_idempotency_key, NEW.checkout_request_hash,
          NEW.accepted_quote_id, NEW.accepted_quote_hash
        ) IS DISTINCT FROM ROW(
          OLD.order_number, OLD.gateway_order_id, OLD.user_id,
          OLD.payment_method, OLD.payment_provider,
          OLD.subtotal_toman, OLD.shipping_toman, OLD.discount_toman,
          OLD.coupon_code, OLD.coupon_title, OLD.total_toman, OLD.amount_rial,
          OLD.recipient_name, OLD.recipient_first_name, OLD.recipient_last_name,
          OLD.phone, OLD.email, OLD.province, OLD.city, OLD.address,
          OLD.postal_code, OLD.unit, OLD.shipping_method,
          OLD.checkout_idempotency_key, OLD.checkout_request_hash,
          OLD.accepted_quote_id, OLD.accepted_quote_hash
        ) THEN
          RAISE EXCEPTION 'Order checkout snapshot is immutable'
            USING ERRCODE = '23514';
        END IF;
        RETURN NEW;
      END $$;
      CREATE TRIGGER trg_orders_immutable_checkout_snapshot
        BEFORE UPDATE ON orders
        FOR EACH ROW EXECUTE FUNCTION prevent_order_snapshot_mutation();

      DO $$
      DECLARE missing_foreign_keys integer;
      BEGIN
        SELECT COUNT(*) INTO missing_foreign_keys
        FROM (VALUES
          ('inventory_reservations', 'order_id'),
          ('inventory_reservation_lines', 'reservation_id'),
          ('inventory_reservation_lines', 'product_id'),
          ('inventory_movements', 'reservation_line_id'),
          ('inventory_movements', 'order_id'),
          ('inventory_movements', 'product_id'),
          ('checkout_idempotency_records', 'order_id')
        ) expected(table_name, column_name)
        WHERE NOT EXISTS (
          SELECT 1
          FROM pg_constraint constraint_row
          JOIN pg_class table_row ON table_row.oid = constraint_row.conrelid
          JOIN pg_attribute attribute_row
            ON attribute_row.attrelid = table_row.oid
           AND attribute_row.attnum = ANY (constraint_row.conkey)
          WHERE constraint_row.contype = 'f'
            AND table_row.relname = expected.table_name
            AND attribute_row.attname = expected.column_name
            AND constraint_row.confdeltype = 'r'
        );
        IF missing_foreign_keys > 0 THEN
          RAISE EXCEPTION 'Commerce hardening requires % missing ON DELETE RESTRICT foreign key(s)', missing_foreign_keys;
        END IF;
      END $$;

      DO $$
      DECLARE
        product_count bigint;
        order_count bigint;
        order_item_count bigint;
        reservation_count bigint;
        reservation_line_count bigint;
        movement_count bigint;
        reserved_quantity bigint;
        committed_quantity bigint;
        released_quantity bigint;
      BEGIN
        SELECT COUNT(*) INTO product_count FROM products;
        SELECT COUNT(*) INTO order_count FROM orders;
        SELECT COUNT(*) INTO order_item_count FROM order_items;
        SELECT COUNT(*) INTO reservation_count FROM inventory_reservations;
        SELECT COUNT(*) INTO reservation_line_count FROM inventory_reservation_lines;
        SELECT COUNT(*) INTO movement_count FROM inventory_movements;
        SELECT COALESCE(SUM(quantity), 0) INTO reserved_quantity FROM inventory_reservation_lines WHERE status = 'reserved';
        SELECT COALESCE(SUM(quantity), 0) INTO committed_quantity FROM inventory_reservation_lines WHERE status = 'committed';
        SELECT COALESCE(SUM(quantity), 0) INTO released_quantity FROM inventory_reservation_lines WHERE status = 'released';
        RAISE NOTICE 'commerce_hardening_after products=% orders=% order_items=% reservations=% lines=% movements=% reserved=% committed=% released=%',
          product_count, order_count, order_item_count, reservation_count,
          reservation_line_count, movement_count, reserved_quantity,
          committed_quantity, released_quantity;
      END $$;
      RESET lock_timeout;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP TRIGGER IF EXISTS trg_orders_immutable_checkout_snapshot ON orders;
      DROP FUNCTION IF EXISTS prevent_order_snapshot_mutation();
      DROP INDEX IF EXISTS ux_inventory_movement_reserve;
      DROP INDEX IF EXISTS ux_inventory_movement_terminal_transition;
      ALTER TABLE orders
        DROP CONSTRAINT IF EXISTS chk_orders_accepted_quote_pair,
        DROP CONSTRAINT IF EXISTS fk_orders_accepted_quote,
        DROP COLUMN IF EXISTS accepted_quote_hash,
        DROP COLUMN IF EXISTS accepted_quote_id;
      DROP TABLE IF EXISTS checkout_quotes;
    `);
  }
}
