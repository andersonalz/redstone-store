import type { MigrationInterface, QueryRunner } from 'typeorm';

export class V1SupportAndPasswordReset1722200000021 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE password_reset_tokens (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        token_hash varchar NOT NULL UNIQUE,
        user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        expires_at timestamptz NOT NULL,
        used_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX idx_password_reset_tokens_user_id ON password_reset_tokens(user_id);
      CREATE INDEX idx_password_reset_tokens_expires_at ON password_reset_tokens(expires_at);

      CREATE TABLE contact_messages (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        name varchar NOT NULL,
        phone varchar NOT NULL,
        subject varchar NOT NULL,
        message text NOT NULL,
        status varchar NOT NULL DEFAULT 'new' CHECK (status IN ('new','in_progress','resolved')),
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX idx_contact_messages_status_created ON contact_messages(status, created_at DESC);

      CREATE TABLE spare_part_requests (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        order_id uuid NOT NULL REFERENCES orders(id) ON DELETE RESTRICT,
        order_number varchar NOT NULL,
        phone varchar NOT NULL,
        product_reference varchar NOT NULL,
        sheet_number varchar NOT NULL,
        part_number varchar NOT NULL,
        description text NOT NULL DEFAULT '',
        status varchar NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted','reviewing','fulfilled','rejected')),
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX idx_spare_part_requests_status_created ON spare_part_requests(status, created_at DESC);
      CREATE INDEX idx_spare_part_requests_order_id ON spare_part_requests(order_id);

      CREATE TABLE newsletter_subscriptions (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        email varchar NOT NULL UNIQUE,
        active boolean NOT NULL DEFAULT true,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      );
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP TABLE IF EXISTS newsletter_subscriptions;
      DROP TABLE IF EXISTS spare_part_requests;
      DROP TABLE IF EXISTS contact_messages;
      DROP TABLE IF EXISTS password_reset_tokens;
    `);
  }
}
