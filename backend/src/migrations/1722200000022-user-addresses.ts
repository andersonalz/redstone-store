import type { MigrationInterface, QueryRunner } from 'typeorm';

export class UserAddresses1722200000022 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE user_addresses (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        title varchar NOT NULL DEFAULT 'آدرس من',
        recipient_name varchar NOT NULL,
        phone varchar NOT NULL,
        province varchar NOT NULL,
        city varchar NOT NULL,
        street varchar NOT NULL,
        alley varchar NOT NULL DEFAULT '',
        plaque varchar NOT NULL,
        unit varchar NOT NULL DEFAULT '',
        postal_code varchar NOT NULL,
        is_default boolean NOT NULL DEFAULT false,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX idx_user_addresses_user_id ON user_addresses(user_id);
      CREATE INDEX idx_user_addresses_default ON user_addresses(user_id, is_default);
    `);
  }
  public async down(queryRunner: QueryRunner): Promise<void> { await queryRunner.query('DROP TABLE IF EXISTS user_addresses'); }
}
