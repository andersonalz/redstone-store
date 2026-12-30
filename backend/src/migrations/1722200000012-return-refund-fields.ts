import { MigrationInterface, QueryRunner } from 'typeorm';

export class ReturnRefundFields1722200000012 implements MigrationInterface {
  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      ALTER TABLE return_requests ALTER COLUMN status DROP DEFAULT;
      ALTER TYPE return_status RENAME VALUE 'requested' TO 'submitted';
      ALTER TABLE return_requests ALTER COLUMN status SET DEFAULT 'submitted';

      ALTER TABLE return_requests
        ADD COLUMN IF NOT EXISTS refund_amount_rial bigint,
        ADD COLUMN IF NOT EXISTS refund_requested_at timestamptz,
        ADD COLUMN IF NOT EXISTS refunded_at timestamptz,
        ADD COLUMN IF NOT EXISTS refund_failed_at timestamptz,
        ADD COLUMN IF NOT EXISTS refund_error text,
        ADD COLUMN IF NOT EXISTS inventory_restored_at timestamptz;

      UPDATE return_requests
      SET refund_amount_rial = orders.amount_rial
      FROM orders
      WHERE orders.id = return_requests.order_id
        AND return_requests.status IN ('refund_pending', 'refunded', 'refund_failed')
        AND return_requests.refund_amount_rial IS NULL;

      UPDATE return_requests
      SET refund_requested_at = updated_at
      WHERE status IN ('refund_pending', 'refunded', 'refund_failed')
        AND refund_requested_at IS NULL;

      UPDATE return_requests
      SET refunded_at = updated_at
      WHERE status = 'refunded' AND refunded_at IS NULL;

      UPDATE return_requests
      SET refund_failed_at = updated_at
      WHERE status = 'refund_failed' AND refund_failed_at IS NULL;

      WITH returned_quantities AS (
        SELECT order_items.product_id, SUM(order_items.quantity)::integer AS quantity
        FROM return_requests
        INNER JOIN orders
          ON orders.id = return_requests.order_id
         AND orders.inventory_reservation_status = 'committed'
        INNER JOIN order_items
          ON order_items.order_id = return_requests.order_id
        WHERE return_requests.status IN (
          'received',
          'refund_pending',
          'refund_failed',
          'refunded'
        )
          AND return_requests.inventory_restored_at IS NULL
        GROUP BY order_items.product_id
      )
      UPDATE products
      SET stock = products.stock + returned_quantities.quantity
      FROM returned_quantities
      WHERE products.id = returned_quantities.product_id;

      UPDATE return_requests
      SET inventory_restored_at = return_requests.updated_at
      FROM orders
      WHERE orders.id = return_requests.order_id
        AND orders.inventory_reservation_status = 'committed'
        AND return_requests.status IN (
          'received',
          'refund_pending',
          'refund_failed',
          'refunded'
        )
        AND return_requests.inventory_restored_at IS NULL;

      UPDATE return_requests
      SET status = 'refund_failed',
          refund_failed_at = COALESCE(refund_failed_at, updated_at),
          refund_error = COALESCE(
            refund_error,
            'Legacy refunded record missing refund reference'
          )
      WHERE status = 'refunded'
        AND NULLIF(BTRIM(refund_reference), '') IS NULL;

      UPDATE orders
      SET status = 'refund_pending',
          payment_status = 'refund_pending'
      FROM return_requests
      WHERE return_requests.order_id = orders.id
        AND return_requests.status = 'refund_failed'
        AND return_requests.refund_error =
          'Legacy refunded record missing refund reference'
        AND orders.status = 'refunded';

      CREATE UNIQUE INDEX IF NOT EXISTS uq_return_requests_refund_reference
        ON return_requests (refund_reference)
        WHERE refund_reference IS NOT NULL;
    `);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`
      DROP INDEX IF EXISTS uq_return_requests_refund_reference;
      ALTER TABLE return_requests
        DROP COLUMN IF EXISTS inventory_restored_at,
        DROP COLUMN IF EXISTS refund_error,
        DROP COLUMN IF EXISTS refund_failed_at,
        DROP COLUMN IF EXISTS refunded_at,
        DROP COLUMN IF EXISTS refund_requested_at,
        DROP COLUMN IF EXISTS refund_amount_rial;

      ALTER TABLE return_requests ALTER COLUMN status DROP DEFAULT;
      ALTER TYPE return_status RENAME VALUE 'submitted' TO 'requested';
      ALTER TABLE return_requests ALTER COLUMN status SET DEFAULT 'requested';
    `);
  }
}
