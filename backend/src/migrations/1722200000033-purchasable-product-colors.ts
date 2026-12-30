import type { MigrationInterface, QueryRunner } from 'typeorm';

export class PurchasableProductColors1722200000033 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE products
        ADD COLUMN parent_product_id integer REFERENCES products(id) ON DELETE RESTRICT,
        ADD COLUMN color_hex varchar(7),
        ADD CONSTRAINT product_color_pair CHECK (
          (parent_product_id IS NULL AND color_hex IS NULL) OR
          (parent_product_id IS NOT NULL AND color_hex IS NOT NULL AND color_hex ~ '^#[0-9a-f]{6}$')
        ),
        ADD CONSTRAINT product_color_unique UNIQUE (parent_product_id, color_hex)
    `);
    await queryRunner.query(`
      WITH variants AS (
        INSERT INTO products (
          parent_product_id, color_hex, slug, sku, title, subtitle, category, category_label,
          price_toman, rating, reviews, pieces, time_label, minutes, difficulty, age_label,
          image_position, mechanical, gift_suitable, stock, description, dimensions, images, published
        )
        SELECT p.id, lower(c.value->>'hex'), 'color-' || generated.id, 'COLOR-' || generated.id,
          p.title || ' – ' || (c.value->>'name'), p.subtitle, p.category, p.category_label,
          COALESCE((c.value->>'priceToman')::integer, p.price_toman),
          p.rating, p.reviews, p.pieces, p.time_label, p.minutes, p.difficulty, p.age_label,
          p.image_position, p.mechanical, p.gift_suitable, COALESCE((c.value->>'stock')::integer, 0),
          p.description, p.dimensions, p.images, p.published
        FROM products p
        CROSS JOIN LATERAL jsonb_array_elements(p.colors) c(value)
        CROSS JOIN LATERAL (SELECT gen_random_uuid() AS id WHERE c.value IS NOT NULL) generated
        RETURNING id, stock
      )
      INSERT INTO inventory_movements (product_id, type, quantity, stock_delta, reserved_delta, reason)
      SELECT id, 'admin_adjustment', stock, stock, 0, 'product_color_backfill'
      FROM variants WHERE stock > 0
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DO $$ BEGIN
        IF EXISTS (
          SELECT 1 FROM inventory_movements m JOIN products p ON p.id = m.product_id
          WHERE p.parent_product_id IS NOT NULL AND m.reason IS DISTINCT FROM 'product_color_backfill'
        ) THEN
          RAISE EXCEPTION 'Cannot revert color inventory after variant activity';
        END IF;
      END $$;
      DELETE FROM inventory_movements m USING products p
      WHERE m.product_id = p.id AND p.parent_product_id IS NOT NULL AND m.reason = 'product_color_backfill';
      DELETE FROM products WHERE parent_product_id IS NOT NULL;
      ALTER TABLE products DROP COLUMN color_hex, DROP COLUMN parent_product_id;
    `);
  }
}
