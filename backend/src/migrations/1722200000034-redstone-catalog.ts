import type { MigrationInterface, QueryRunner } from 'typeorm';

export class RedstoneCatalog1722200000034 implements MigrationInterface {
  async up(query: QueryRunner): Promise<void> {
    await query.query(`INSERT INTO product_categories(key,label,sort_order) VALUES ('machines','دستگاه برش سنگ',0),('spare-parts','قطعات یدکی دستگاه',1) ON CONFLICT(key) DO NOTHING`);
  }
  async down(): Promise<void> {
    // Categories can contain merchant products after deployment.
  }
}
