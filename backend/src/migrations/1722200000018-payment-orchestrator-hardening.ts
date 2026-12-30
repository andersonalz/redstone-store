import { MigrationInterface, QueryRunner } from 'typeorm';

export class PaymentOrchestratorHardening1722200000018 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE payment_transactions
        ADD COLUMN IF NOT EXISTS token_attempt_count integer NOT NULL DEFAULT 0,
        ADD COLUMN IF NOT EXISTS token_resolution_deadline timestamptz;

      UPDATE payment_transactions p
      SET token_attempt_count = CASE
            WHEN p.token_requested_at IS NULL THEN 0
            ELSE GREATEST(p.token_attempt_count, 1)
          END,
          token_resolution_deadline = COALESCE(
            p.token_resolution_deadline,
            LEAST(
              COALESCE(p.token_expires_at, p.token_requested_at + interval '20 minutes'),
              COALESCE(o.reservation_expires_at, p.token_requested_at + interval '20 minutes')
            )
          )
      FROM orders o
      WHERE o.id = p.order_id;

      DO $$ BEGIN
        ALTER TABLE payment_transactions
          ADD CONSTRAINT chk_payment_token_attempt_count
          CHECK (token_attempt_count >= 0);
      EXCEPTION WHEN duplicate_object THEN NULL; END $$;

      CREATE INDEX IF NOT EXISTS idx_payment_token_resolution_due
        ON payment_transactions(token_resolution_deadline, id)
        WHERE status = 'token_requesting' AND gateway_token IS NULL;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP INDEX IF EXISTS idx_payment_token_resolution_due;
      ALTER TABLE payment_transactions
        DROP CONSTRAINT IF EXISTS chk_payment_token_attempt_count,
        DROP COLUMN IF EXISTS token_resolution_deadline,
        DROP COLUMN IF EXISTS token_attempt_count;
    `);
  }
}
