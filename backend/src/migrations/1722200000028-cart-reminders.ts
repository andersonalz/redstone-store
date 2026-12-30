import type { MigrationInterface, QueryRunner } from 'typeorm';
export class CartReminders1722200000028 implements MigrationInterface {
  async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE user_carts ADD COLUMN episode_id uuid NOT NULL DEFAULT gen_random_uuid()`);
    await q.query(`CREATE TABLE cart_reminder_settings (
      id integer PRIMARY KEY CHECK(id=1), enabled boolean NOT NULL DEFAULT false,
      wait_minutes integer NOT NULL DEFAULT 15 CHECK(wait_minutes BETWEEN 1 AND 43200),
      subject varchar(160) NOT NULL, body varchar(4000) NOT NULL,
      updated_by uuid REFERENCES users(id), updated_at timestamptz NOT NULL DEFAULT now(),
      last_run_at timestamptz, last_error text, last_sent_count integer NOT NULL DEFAULT 0
    )`);
    await q.query(`INSERT INTO cart_reminder_settings(id,subject,body) VALUES(1,'سبد خرید شما منتظر شماست','هنوز کالاهایی در سبد خرید شما باقی مانده است. برای بررسی و تکمیل خرید، به سبد خرید خود در فروشگاه مراجعه کنید.')`);
    await q.query(`CREATE TABLE cart_reminder_deliveries (
      user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      episode_id uuid NOT NULL, message_id uuid UNIQUE REFERENCES support_messages(id) ON DELETE SET NULL,
      sent_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(user_id,episode_id)
    )`);
    await q.query(`CREATE INDEX idx_cart_reminder_deliveries_sent ON cart_reminder_deliveries(sent_at DESC)`);
  }
  async down(q: QueryRunner): Promise<void> {
    await q.query('DROP TABLE cart_reminder_deliveries'); await q.query('DROP TABLE cart_reminder_settings'); await q.query('ALTER TABLE user_carts DROP COLUMN episode_id');
  }
}
