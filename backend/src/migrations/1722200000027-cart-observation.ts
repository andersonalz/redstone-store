import type { MigrationInterface, QueryRunner } from 'typeorm';
export class CartObservation1722200000027 implements MigrationInterface {
  async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE TABLE user_carts (user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      items jsonb NOT NULL DEFAULT '[]', source_items jsonb NOT NULL DEFAULT '[]',
      started_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
      last_synced_at timestamptz NOT NULL DEFAULT now())`);
    await q.query(`CREATE INDEX idx_user_carts_updated ON user_carts(updated_at) WHERE items <> '[]'::jsonb`);
    await q.query(`CREATE FUNCTION settle_observed_cart() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF NEW.payment_status = 'paid' AND OLD.payment_status IS DISTINCT FROM 'paid' THEN
        UPDATE user_carts c SET items = coalesce((SELECT jsonb_agg(jsonb_build_object('productId', (line->>'productId')::int, 'quantity', (line->>'quantity')::int - coalesce(bought.quantity,0)) ORDER BY (line->>'productId')::int)
          FROM jsonb_array_elements(c.items) line LEFT JOIN (SELECT product_id, sum(quantity)::int quantity FROM order_items WHERE order_id = NEW.id GROUP BY product_id) bought ON bought.product_id = (line->>'productId')::int
          WHERE (line->>'quantity')::int > coalesce(bought.quantity,0)), '[]'::jsonb)
          WHERE c.user_id::text = NEW.user_id::text AND c.updated_at <= NEW.created_at;
      END IF; RETURN NEW; END $$`);
    await q.query(`CREATE TRIGGER settle_observed_cart_paid AFTER UPDATE OF payment_status ON orders FOR EACH ROW EXECUTE FUNCTION settle_observed_cart()`);
  }
  async down(q: QueryRunner): Promise<void> {
    await q.query('DROP TRIGGER settle_observed_cart_paid ON orders'); await q.query('DROP FUNCTION settle_observed_cart()'); await q.query('DROP TABLE user_carts');
  }
}
