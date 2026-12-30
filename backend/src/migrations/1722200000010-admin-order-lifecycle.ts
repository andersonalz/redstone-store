import { MigrationInterface, QueryRunner } from 'typeorm';

export class AdminOrderLifecycle1722200000010 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE orders
        ADD COLUMN IF NOT EXISTS shipped_at timestamptz;

      ALTER TABLE return_requests
        ADD COLUMN IF NOT EXISTS refund_reference varchar;

      CREATE INDEX IF NOT EXISTS idx_orders_status ON orders (status);
      CREATE INDEX IF NOT EXISTS idx_orders_payment_status_paid_at
        ON orders (payment_status, paid_at);
      CREATE INDEX IF NOT EXISTS idx_payment_transactions_status
        ON payment_transactions (status);
      CREATE INDEX IF NOT EXISTS idx_return_requests_status
        ON return_requests (status);
      CREATE INDEX IF NOT EXISTS idx_products_available_stock
        ON products ((stock - reserved_stock));
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP INDEX IF EXISTS idx_products_available_stock;
      DROP INDEX IF EXISTS idx_return_requests_status;
      DROP INDEX IF EXISTS idx_payment_transactions_status;
      DROP INDEX IF EXISTS idx_orders_payment_status_paid_at;
      DROP INDEX IF EXISTS idx_orders_status;
      ALTER TABLE return_requests DROP COLUMN IF EXISTS refund_reference;
      ALTER TABLE orders DROP COLUMN IF EXISTS shipped_at;
    `);
  }
}
