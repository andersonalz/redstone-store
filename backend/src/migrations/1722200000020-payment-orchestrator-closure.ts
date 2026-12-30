import { MigrationInterface, QueryRunner } from 'typeorm';

export class PaymentOrchestratorClosure1722200000020 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE payment_transactions
        ADD COLUMN IF NOT EXISTS token_operation_key varchar,
        ADD COLUMN IF NOT EXISTS verify_operation_key varchar,
        ADD COLUMN IF NOT EXISTS reverse_operation_key varchar;

      UPDATE payment_transactions
      SET token_operation_key = 'sep:token:' || id::text || ':' || token_attempt_count::text
      WHERE token_operation_key IS NULL AND token_attempt_count > 0;
      UPDATE payment_transactions
      SET verify_operation_key = 'sep:verify:' || id::text || ':' || verify_attempt_count::text
      WHERE verify_operation_key IS NULL AND verify_attempt_count > 0;
      UPDATE payment_transactions
      SET reverse_operation_key = 'sep:reverse:' || id::text || ':' || reverse_attempt_count::text
      WHERE reverse_operation_key IS NULL AND reverse_attempt_count > 0;

      CREATE UNIQUE INDEX IF NOT EXISTS idx_payment_token_operation_key
        ON payment_transactions(token_operation_key)
        WHERE token_operation_key IS NOT NULL;
      CREATE UNIQUE INDEX IF NOT EXISTS idx_payment_verify_operation_key
        ON payment_transactions(verify_operation_key)
        WHERE verify_operation_key IS NOT NULL;
      CREATE UNIQUE INDEX IF NOT EXISTS idx_payment_reverse_operation_key
        ON payment_transactions(reverse_operation_key)
        WHERE reverse_operation_key IS NOT NULL;

      DO $$ BEGIN
        ALTER TABLE payment_transactions
          ADD CONSTRAINT chk_payment_token_operation_key
          CHECK (token_operation_key IS NULL OR token_operation_key ~ '^sep:token:[0-9a-f-]{36}:[1-9][0-9]*$') NOT VALID;
      EXCEPTION WHEN duplicate_object THEN NULL; END $$;
      DO $$ BEGIN
        ALTER TABLE payment_transactions
          ADD CONSTRAINT chk_payment_verify_operation_key
          CHECK (verify_operation_key IS NULL OR verify_operation_key ~ '^sep:verify:[0-9a-f-]{36}:[1-9][0-9]*$') NOT VALID;
      EXCEPTION WHEN duplicate_object THEN NULL; END $$;
      DO $$ BEGIN
        ALTER TABLE payment_transactions
          ADD CONSTRAINT chk_payment_reverse_operation_key
          CHECK (reverse_operation_key IS NULL OR reverse_operation_key ~ '^sep:reverse:[0-9a-f-]{36}:[1-9][0-9]*$') NOT VALID;
      EXCEPTION WHEN duplicate_object THEN NULL; END $$;

      ALTER TABLE payment_transactions VALIDATE CONSTRAINT chk_payment_token_operation_key;
      ALTER TABLE payment_transactions VALIDATE CONSTRAINT chk_payment_verify_operation_key;
      ALTER TABLE payment_transactions VALIDATE CONSTRAINT chk_payment_reverse_operation_key;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP INDEX IF EXISTS idx_payment_reverse_operation_key;
      DROP INDEX IF EXISTS idx_payment_verify_operation_key;
      DROP INDEX IF EXISTS idx_payment_token_operation_key;
      ALTER TABLE payment_transactions
        DROP CONSTRAINT IF EXISTS chk_payment_reverse_operation_key,
        DROP CONSTRAINT IF EXISTS chk_payment_verify_operation_key,
        DROP CONSTRAINT IF EXISTS chk_payment_token_operation_key,
        DROP COLUMN IF EXISTS reverse_operation_key,
        DROP COLUMN IF EXISTS verify_operation_key,
        DROP COLUMN IF EXISTS token_operation_key;
    `);
  }
}
