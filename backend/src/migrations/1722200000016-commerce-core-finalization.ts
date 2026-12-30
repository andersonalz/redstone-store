import { MigrationInterface, QueryRunner } from 'typeorm';
import { INVENTORY_INTEGRITY_RULES } from '../orders/inventory-integrity-rules';

const preflight = INVENTORY_INTEGRITY_RULES.map((rule) => `
  SELECT count INTO issue_count FROM (${rule.preflightSql}) AS rule_result;
  IF issue_count > 0 THEN
    RAISE EXCEPTION 'Commerce finalization preflight failed: ${rule.type}=%', issue_count
      USING ERRCODE = '23514';
  END IF;
`).join('\n');

export class CommerceCoreFinalization1722200000016 implements MigrationInterface {
  public readonly transaction = false;

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      SET lock_timeout = '5s';
      DO $preflight$
      DECLARE issue_count integer;
      BEGIN
        ${preflight}
      END $preflight$;
      RESET lock_timeout;
    `);
    await queryRunner.query(`ALTER TYPE order_status ADD VALUE IF NOT EXISTS 'payment_resolution_required' AFTER 'pending_payment'`);
    await queryRunner.query(`ALTER TYPE payment_attempt_status ADD VALUE IF NOT EXISTS 'verify_retry_pending' AFTER 'verifying'`);
    await queryRunner.query(`ALTER TYPE payment_attempt_status ADD VALUE IF NOT EXISTS 'reversed' AFTER 'expired'`);
    await queryRunner.query(`ALTER TYPE inventory_movement_type ADD VALUE IF NOT EXISTS 'reconciliation_adjustment' AFTER 'admin_adjustment'`);
    await queryRunner.query(`
      SET lock_timeout = '5s';
      ALTER TABLE inventory_movements
        DROP CONSTRAINT chk_inventory_movement_deltas,
        ADD CONSTRAINT chk_inventory_movement_deltas CHECK (
          (type = 'reserve' AND stock_delta = 0 AND reserved_delta = quantity)
          OR (type = 'release' AND stock_delta = 0 AND reserved_delta = -quantity)
          OR (type = 'commit' AND stock_delta = -quantity AND reserved_delta = -quantity)
          OR (type = 'return' AND stock_delta = quantity AND reserved_delta = 0)
          OR (type = 'admin_adjustment' AND reserved_delta = 0 AND stock_delta <> 0)
          OR (type = 'reconciliation_adjustment' AND stock_delta = 0
              AND reserved_delta <> 0 AND abs(reserved_delta) = quantity)
        );
      ALTER TABLE orders
        ADD COLUMN payment_resolution_required_at timestamptz,
        ADD COLUMN next_payment_resolution_at timestamptz,
        ADD COLUMN reservation_release_blocked_at timestamptz,
        ADD COLUMN reservation_release_block_reason varchar;
      CREATE INDEX idx_orders_expiry_scheduler
        ON orders (reservation_expires_at, id)
        WHERE status = 'pending_payment' AND payment_resolution_required_at IS NULL;
      CREATE INDEX idx_orders_payment_resolution
        ON orders (next_payment_resolution_at, id)
        WHERE status = 'payment_resolution_required';
      CREATE INDEX idx_orders_accepted_quote_id ON orders (accepted_quote_id)
        WHERE accepted_quote_id IS NOT NULL;

      ALTER TABLE checkout_quotes
        ADD COLUMN user_id uuid,
        ADD COLUMN session_identifier varchar(128),
        ADD CONSTRAINT fk_checkout_quotes_user
          FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL;
      CREATE INDEX idx_checkout_quotes_created_at ON checkout_quotes (created_at);
      CREATE INDEX idx_checkout_quotes_user_active ON checkout_quotes (user_id, expires_at)
        WHERE user_id IS NOT NULL;
      CREATE INDEX idx_checkout_quotes_session_active ON checkout_quotes (session_identifier, expires_at)
        WHERE session_identifier IS NOT NULL;
      CREATE INDEX idx_checkout_quotes_reuse
        ON checkout_quotes (request_hash, user_id, session_identifier, expires_at DESC);

      CREATE TABLE inventory_integrity_jobs (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        status varchar NOT NULL CHECK (status IN ('queued','running','completed','failed')),
        requested_by uuid REFERENCES users(id) ON DELETE SET NULL,
        request_id varchar,
        report jsonb,
        error_code varchar,
        error_message text,
        started_at timestamptz,
        completed_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX idx_inventory_integrity_jobs_status_created
        ON inventory_integrity_jobs (status, created_at);

      CREATE OR REPLACE FUNCTION prevent_order_item_snapshot_mutation()
      RETURNS trigger LANGUAGE plpgsql AS $$
      DECLARE
        mutation_mode text := current_setting('app.commerce_snapshot_mutation_mode', true);
        actor_id uuid;
        target_order_id uuid := CASE WHEN TG_OP='DELETE' THEN OLD.order_id ELSE NEW.order_id END;
      BEGIN
        IF mutation_mode IN ('checkout_create','migration','authorized_repair','test') THEN
          IF mutation_mode = 'authorized_repair' THEN
            actor_id := NULLIF(current_setting('app.commerce_snapshot_actor_id', true), '')::uuid;
            INSERT INTO audit_logs(actor_user_id, action, entity_type, entity_id, details)
            VALUES(actor_id, 'order.snapshot_authorized_repair', 'order', target_order_id::text,
              jsonb_build_object('table','order_items','operation',TG_OP,'mode',mutation_mode));
          END IF;
          RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END;
        END IF;

        -- One legacy item is permitted only for pre-24.1 orders without an
        -- accepted quote. Multi-line runtime checkout always sets checkout_create.
        IF TG_OP='INSERT' AND NOT EXISTS (
          SELECT 1 FROM order_items WHERE order_id=NEW.order_id
        ) AND EXISTS (
          SELECT 1 FROM orders WHERE id=NEW.order_id AND accepted_quote_id IS NULL
        ) THEN
          RETURN NEW;
        END IF;

        RAISE EXCEPTION 'Order item checkout snapshot is immutable'
          USING ERRCODE='23514', HINT='ORDER_SNAPSHOT_IMMUTABLE';
      END $$;
      CREATE TRIGGER trg_order_items_immutable_checkout_snapshot
        BEFORE INSERT OR UPDATE OR DELETE ON order_items
        FOR EACH ROW EXECUTE FUNCTION prevent_order_item_snapshot_mutation();

      DO $index_check$
      DECLARE invalid_count integer;
      BEGIN
        SELECT COUNT(*) INTO invalid_count
        FROM (VALUES
          ('ux_inventory_movement_terminal_transition', ARRAY['reservation_line_id']::text[], ARRAY['commit','release']::text[]),
          ('ux_inventory_movement_reserve', ARRAY['reservation_line_id']::text[], ARRAY['reserve']::text[])
        ) expected(index_name, columns, required_values)
        LEFT JOIN LATERAL (
          SELECT ns.nspname schema_name, tbl.relname table_name, am.amname method,
                 i.indisunique, pg_get_expr(i.indpred,i.indrelid) predicate,
                 ARRAY(SELECT att.attname::text FROM unnest(i.indkey) WITH ORDINALITY k(attnum,ord)
                       JOIN pg_attribute att ON att.attrelid=i.indrelid AND att.attnum=k.attnum
                       WHERE k.attnum>0 ORDER BY k.ord) columns
          FROM pg_index i JOIN pg_class idx ON idx.oid=i.indexrelid
          JOIN pg_class tbl ON tbl.oid=i.indrelid
          JOIN pg_namespace ns ON ns.oid=tbl.relnamespace
          JOIN pg_am am ON am.oid=idx.relam
          WHERE idx.relname=expected.index_name
        ) actual ON true
        WHERE actual.schema_name IS DISTINCT FROM 'public'
           OR actual.table_name IS DISTINCT FROM 'inventory_movements'
           OR actual.method IS DISTINCT FROM 'btree'
           OR actual.indisunique IS DISTINCT FROM true
           OR actual.columns IS DISTINCT FROM expected.columns
           OR actual.predicate IS NULL
           OR EXISTS (SELECT 1 FROM unnest(expected.required_values) value WHERE actual.predicate NOT LIKE '%'||value||'%');
        IF invalid_count > 0 THEN
          RAISE EXCEPTION 'COMMERCE_INDEX_DEFINITION_INVALID: % index definition(s)', invalid_count
            USING ERRCODE='23514';
        END IF;
      END $index_check$;
      RESET lock_timeout;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP TRIGGER IF EXISTS trg_order_items_immutable_checkout_snapshot ON order_items;
      DROP FUNCTION IF EXISTS prevent_order_item_snapshot_mutation();
      DROP TABLE IF EXISTS inventory_integrity_jobs;
      DROP INDEX IF EXISTS idx_checkout_quotes_reuse;
      DROP INDEX IF EXISTS idx_checkout_quotes_session_active;
      DROP INDEX IF EXISTS idx_checkout_quotes_user_active;
      DROP INDEX IF EXISTS idx_checkout_quotes_created_at;
      ALTER TABLE checkout_quotes DROP CONSTRAINT IF EXISTS fk_checkout_quotes_user,
        DROP COLUMN IF EXISTS session_identifier, DROP COLUMN IF EXISTS user_id;
      DROP INDEX IF EXISTS idx_orders_accepted_quote_id;
      DROP INDEX IF EXISTS idx_orders_payment_resolution;
      DROP INDEX IF EXISTS idx_orders_expiry_scheduler;
      ALTER TABLE orders
        DROP COLUMN IF EXISTS reservation_release_block_reason,
        DROP COLUMN IF EXISTS reservation_release_blocked_at,
        DROP COLUMN IF EXISTS next_payment_resolution_at,
        DROP COLUMN IF EXISTS payment_resolution_required_at;
    `);
  }
}
