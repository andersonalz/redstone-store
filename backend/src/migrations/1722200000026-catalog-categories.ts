import type { MigrationInterface, QueryRunner } from 'typeorm';
export class CatalogCategories1722200000026 implements MigrationInterface {
  async up(query: QueryRunner): Promise<void> {
    await query.query(`CREATE TABLE product_categories (
      key varchar(100) PRIMARY KEY, label varchar(120) NOT NULL,
      sort_order integer NOT NULL DEFAULT 0,
      created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
    )`);
    await query.query(`UPDATE products SET category = 'uncategorized', category_label = 'دسته‌بندی نشده' WHERE btrim(category) = ''`);
    await query.query(`INSERT INTO product_categories (key, label)
      SELECT category, coalesce(nullif(min(btrim(category_label)), ''), category) FROM products GROUP BY category`);
    await query.query(`UPDATE products p SET category_label = c.label FROM product_categories c WHERE p.category = c.key`);
    await query.query(`ALTER TABLE products ADD COLUMN gift_suitable boolean NOT NULL DEFAULT false`);
    // Preserve the previous storefront gift selection for existing products only.
    await query.query(`UPDATE products SET gift_suitable = (price_toman <= 2000000 AND difficulty <> 'حرفه‌ای')`);
    await query.query(`ALTER TABLE products ADD CONSTRAINT fk_products_category FOREIGN KEY (category) REFERENCES product_categories(key) ON UPDATE CASCADE ON DELETE RESTRICT`);
    // Keep legacy product writers, imports and admin forms consistent with the registry.
    await query.query(`CREATE FUNCTION sync_product_category() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        INSERT INTO product_categories (key, label) VALUES (NEW.category, coalesce(nullif(btrim(NEW.category_label), ''), NEW.category)) ON CONFLICT (key) DO NOTHING;
        SELECT label INTO NEW.category_label FROM product_categories WHERE key = NEW.category;
        IF TG_OP = 'UPDATE' THEN NEW.updated_at = now(); END IF;
        RETURN NEW;
      END $$`);
    await query.query(`CREATE TRIGGER products_category_sync BEFORE INSERT OR UPDATE OF category, category_label ON products FOR EACH ROW EXECUTE FUNCTION sync_product_category()`);
    await query.query(`CREATE FUNCTION propagate_category_label() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        UPDATE products SET category_label = NEW.label, updated_at = now() WHERE category = NEW.key AND category_label IS DISTINCT FROM NEW.label;
        RETURN NEW;
      END $$`);
    await query.query(`CREATE TRIGGER category_label_sync AFTER UPDATE OF label ON product_categories FOR EACH ROW EXECUTE FUNCTION propagate_category_label()`);
    await query.query(`CREATE INDEX idx_products_category_published ON products(category, published)`);
  }
  async down(query: QueryRunner): Promise<void> {
    await query.query(`DROP TRIGGER category_label_sync ON product_categories`);
    await query.query(`DROP FUNCTION propagate_category_label()`);
    await query.query(`DROP TRIGGER products_category_sync ON products`);
    await query.query(`DROP FUNCTION sync_product_category()`);
    await query.query(`DROP INDEX idx_products_category_published`);
    await query.query(`ALTER TABLE products DROP CONSTRAINT fk_products_category, DROP COLUMN gift_suitable`);
    await query.query(`DROP TABLE product_categories`);
  }
}
