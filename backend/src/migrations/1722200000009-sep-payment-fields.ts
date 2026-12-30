import { MigrationInterface, QueryRunner } from 'typeorm';

export class SepPaymentFields1722200000009 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE payment_transactions
        ADD COLUMN IF NOT EXISTS terminal_id varchar,
        ADD COLUMN IF NOT EXISTS merchant_order_number varchar,
        ADD COLUMN IF NOT EXISTS token_received_at timestamptz,
        ADD COLUMN IF NOT EXISTS finalized_at timestamptz;

      CREATE TABLE IF NOT EXISTS payment_callback_events (
        id bigserial PRIMARY KEY,
        payment_transaction_id uuid REFERENCES payment_transactions(id) ON DELETE SET NULL,
        provider varchar NOT NULL,
        payload jsonb NOT NULL,
        duplicate boolean NOT NULL DEFAULT false,
        created_at timestamptz NOT NULL DEFAULT now()
      );

      CREATE INDEX IF NOT EXISTS ix_payment_callback_events_transaction_created
        ON payment_callback_events (payment_transaction_id, created_at);
      CREATE INDEX IF NOT EXISTS ix_payment_callback_events_created
        ON payment_callback_events (created_at);

      ALTER TABLE payment_transactions
        DROP CONSTRAINT IF EXISTS chk_payment_attempt_number_positive;
      ALTER TABLE payment_transactions
        ADD CONSTRAINT chk_payment_attempt_number_positive CHECK (attempt_number > 0);
      ALTER TABLE payment_transactions
        DROP CONSTRAINT IF EXISTS chk_payment_amount_rial_positive;
      ALTER TABLE payment_transactions
        ADD CONSTRAINT chk_payment_amount_rial_positive CHECK (amount_rial > 0);
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE payment_transactions
        DROP CONSTRAINT IF EXISTS chk_payment_amount_rial_positive,
        DROP CONSTRAINT IF EXISTS chk_payment_attempt_number_positive;
      DROP TABLE IF EXISTS payment_callback_events;
      ALTER TABLE payment_transactions
        DROP COLUMN IF EXISTS finalized_at,
        DROP COLUMN IF EXISTS token_received_at,
        DROP COLUMN IF EXISTS merchant_order_number,
        DROP COLUMN IF EXISTS terminal_id;
    `);
  }
}
