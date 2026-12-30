import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Closes the remaining Task 24 database contracts without rewriting committed
 * response snapshots or request hashes. Version 1 identifies the existing
 * normalization algorithm; future versions can coexist and replay against the
 * version persisted with the original request.
 */
export class CommerceCoreClosure1722200000019 implements MigrationInterface {
  public readonly transaction = false;

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      SET lock_timeout = '5s';
      SET statement_timeout = '5min';
      ALTER TABLE orders
        ADD COLUMN IF NOT EXISTS checkout_canonical_version smallint NOT NULL DEFAULT 1;
      ALTER TABLE checkout_quotes
        ADD COLUMN IF NOT EXISTS canonical_version smallint NOT NULL DEFAULT 1;
      ALTER TABLE checkout_idempotency_records
        ADD COLUMN IF NOT EXISTS canonical_version smallint NOT NULL DEFAULT 1;
      RESET statement_timeout;
      RESET lock_timeout;
    `);

    await this.addConstraintIfMissing(
      queryRunner,
      'orders',
      'chk_orders_checkout_canonical_version',
      'CHECK (checkout_canonical_version >= 1) NOT VALID',
    );
    await this.addConstraintIfMissing(
      queryRunner,
      'orders',
      'chk_orders_checkout_request_hash_format',
      `CHECK (checkout_request_hash ~ '^[0-9a-f]{64}$') NOT VALID`,
    );
    await this.addConstraintIfMissing(
      queryRunner,
      'checkout_quotes',
      'chk_checkout_quotes_canonical_version',
      'CHECK (canonical_version >= 1) NOT VALID',
    );
    await this.addConstraintIfMissing(
      queryRunner,
      'checkout_quotes',
      'chk_checkout_quotes_quote_hash_format',
      `CHECK (quote_hash ~ '^[0-9a-f]{64}$') NOT VALID`,
    );
    await this.addConstraintIfMissing(
      queryRunner,
      'checkout_quotes',
      'chk_checkout_quotes_request_hash_format',
      `CHECK (request_hash ~ '^[0-9a-f]{64}$') NOT VALID`,
    );
    await this.addConstraintIfMissing(
      queryRunner,
      'checkout_idempotency_records',
      'chk_checkout_idempotency_canonical_version',
      'CHECK (canonical_version >= 1) NOT VALID',
    );
    await this.addConstraintIfMissing(
      queryRunner,
      'checkout_idempotency_records',
      'chk_checkout_idempotency_request_hash_format',
      `CHECK (request_hash ~ '^[0-9a-f]{64}$') NOT VALID`,
    );
    await this.addConstraintIfMissing(
      queryRunner,
      'checkout_idempotency_records',
      'chk_checkout_idempotency_status_code',
      'CHECK (status_code IS NULL OR status_code BETWEEN 100 AND 599) NOT VALID',
    );
    await this.addConstraintIfMissing(
      queryRunner,
      'checkout_idempotency_records',
      'chk_checkout_idempotency_result_atomic',
      `CHECK (
        (order_id IS NULL AND status_code IS NULL AND response_snapshot IS NULL)
        OR
        (order_id IS NOT NULL AND status_code IS NOT NULL AND response_snapshot IS NOT NULL)
      ) NOT VALID`,
    );

    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION prevent_order_checkout_canonical_version_mutation()
      RETURNS trigger LANGUAGE plpgsql AS $function$
      BEGIN
        IF NEW.checkout_canonical_version IS DISTINCT FROM OLD.checkout_canonical_version THEN
          RAISE EXCEPTION 'Order checkout canonical version is immutable'
            USING ERRCODE = '23514', HINT = 'ORDER_SNAPSHOT_IMMUTABLE';
        END IF;
        RETURN NEW;
      END
      $function$;
      DROP TRIGGER IF EXISTS trg_orders_checkout_canonical_version_immutable ON orders;
      CREATE TRIGGER trg_orders_checkout_canonical_version_immutable
        BEFORE UPDATE OF checkout_canonical_version ON orders
        FOR EACH ROW EXECUTE FUNCTION prevent_order_checkout_canonical_version_mutation();
    `);

    await queryRunner.query(`
      SET lock_timeout = '5s';
      SET statement_timeout = '5min';
      ALTER TABLE orders VALIDATE CONSTRAINT chk_orders_checkout_canonical_version;
      ALTER TABLE orders VALIDATE CONSTRAINT chk_orders_checkout_request_hash_format;
      ALTER TABLE checkout_quotes VALIDATE CONSTRAINT chk_checkout_quotes_canonical_version;
      ALTER TABLE checkout_quotes VALIDATE CONSTRAINT chk_checkout_quotes_quote_hash_format;
      ALTER TABLE checkout_quotes VALIDATE CONSTRAINT chk_checkout_quotes_request_hash_format;
      ALTER TABLE checkout_idempotency_records VALIDATE CONSTRAINT chk_checkout_idempotency_canonical_version;
      ALTER TABLE checkout_idempotency_records VALIDATE CONSTRAINT chk_checkout_idempotency_request_hash_format;
      ALTER TABLE checkout_idempotency_records VALIDATE CONSTRAINT chk_checkout_idempotency_status_code;
      ALTER TABLE checkout_idempotency_records VALIDATE CONSTRAINT chk_checkout_idempotency_result_atomic;
      RESET statement_timeout;
      RESET lock_timeout;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP TRIGGER IF EXISTS trg_orders_checkout_canonical_version_immutable ON orders;
      DROP FUNCTION IF EXISTS prevent_order_checkout_canonical_version_mutation();
      SET lock_timeout = '5s';
      ALTER TABLE checkout_idempotency_records
        DROP CONSTRAINT IF EXISTS chk_checkout_idempotency_result_atomic,
        DROP CONSTRAINT IF EXISTS chk_checkout_idempotency_status_code,
        DROP CONSTRAINT IF EXISTS chk_checkout_idempotency_request_hash_format,
        DROP CONSTRAINT IF EXISTS chk_checkout_idempotency_canonical_version,
        DROP COLUMN IF EXISTS canonical_version;
      ALTER TABLE checkout_quotes
        DROP CONSTRAINT IF EXISTS chk_checkout_quotes_request_hash_format,
        DROP CONSTRAINT IF EXISTS chk_checkout_quotes_quote_hash_format,
        DROP CONSTRAINT IF EXISTS chk_checkout_quotes_canonical_version,
        DROP COLUMN IF EXISTS canonical_version;
      ALTER TABLE orders
        DROP CONSTRAINT IF EXISTS chk_orders_checkout_request_hash_format,
        DROP CONSTRAINT IF EXISTS chk_orders_checkout_canonical_version,
        DROP COLUMN IF EXISTS checkout_canonical_version;
      RESET lock_timeout;
    `);
  }

  private async addConstraintIfMissing(
    queryRunner: QueryRunner,
    tableName: string,
    constraintName: string,
    definition: string,
  ): Promise<void> {
    const tableLiteral = tableName.replaceAll("'", "''");
    const constraintLiteral = constraintName.replaceAll("'", "''");
    await queryRunner.query(`
      DO $constraint$
      BEGIN
        IF NOT EXISTS (
          SELECT 1
          FROM pg_constraint constraint_row
          INNER JOIN pg_class table_row ON table_row.oid = constraint_row.conrelid
          INNER JOIN pg_namespace namespace_row ON namespace_row.oid = table_row.relnamespace
          WHERE namespace_row.nspname = 'public'
            AND table_row.relname = '${tableLiteral}'
            AND constraint_row.conname = '${constraintLiteral}'
        ) THEN
          ALTER TABLE public.${tableName} ADD CONSTRAINT ${constraintName} ${definition};
        END IF;
      END
      $constraint$;
    `);
  }
}
