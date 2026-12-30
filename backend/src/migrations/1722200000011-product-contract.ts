import { MigrationInterface, QueryRunner } from 'typeorm';

export class ProductContract1722200000011 implements MigrationInterface {
  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      ALTER TABLE products
        ADD COLUMN IF NOT EXISTS images jsonb NOT NULL DEFAULT '[]'::jsonb;
      ALTER TABLE products
        DROP CONSTRAINT IF EXISTS chk_products_images_array;
      ALTER TABLE products
        ADD CONSTRAINT chk_products_images_array
        CHECK (jsonb_typeof(images) = 'array');
    `);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`
      ALTER TABLE products
        DROP CONSTRAINT IF EXISTS chk_products_images_array;
      ALTER TABLE products
        DROP COLUMN IF EXISTS images;
    `);
  }
}
