import type { MigrationInterface, QueryRunner } from 'typeorm';

export class ProductColors1722200000032 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query("ALTER TABLE products ADD COLUMN colors jsonb NOT NULL DEFAULT '[]'::jsonb");
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE products DROP COLUMN colors');
  }
}
