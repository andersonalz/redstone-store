import 'reflect-metadata';
import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import type { DataSource } from 'typeorm';
import dataSource from '../src/data-source';
import { CategoryService } from '../src/products/category.service';
import { CategoryInputDto } from '../src/products/category.dto';
import { CatalogQueryDto } from '../src/products/catalog-query.dto';
import { ProductsService } from '../src/products/products.service';
import { AdminService } from '../src/admin/admin.service';
import { ConfigService } from '@nestjs/config';
import { AuditService } from '../src/audit/audit.service';
import { AuditLog, Product, ProductCategory, Order, SiteSetting } from '../src/entities/entities';
import { seedProduct, seedUser } from './fixtures/core.fixture';

test('category CRUD preserves products and catalog filters/pagination read persisted attributes', { skip: process.env.CATALOG_DB_TEST !== 'true' }, async () => {
  await dataSource.initialize(); const runner = dataSource.createQueryRunner(); await runner.connect(); await runner.startTransaction();
  try {
    const db = { getRepository: runner.manager.getRepository.bind(runner.manager), transaction: runner.manager.transaction.bind(runner.manager) } as DataSource;
    const audit = new AuditService(db.getRepository(AuditLog)); const categories = new CategoryService(db, audit);
    const catalog = new ProductsService(db.getRepository(Product)); const marker = `catalog-${randomUUID()}`;
    const user = await seedUser(db, { email: `${marker}@example.test` });
    const input = (key: string, label: string) => Object.assign(new CategoryInputDto(), { key, label });
    await categories.save(input(marker, 'دستهٔ آزمون ' + marker), user.id);
    await categories.save(input(marker + '-other', 'جایگزین ' + marker), user.id);
    await assert.rejects(categories.save(input(marker, 'تکراری'), user.id));
    const ids: number[] = [];
    for (let index = 0; index < 23; index++) {
      const product = await seedProduct(db, { title: marker + index, slug: marker + index, sku: marker + index, category: marker, categoryLabel: 'noncanonical label', published: index !== 22, giftSuitable: index % 2 === 0, mechanical: index < 5, difficulty: index < 5 ? 'مبتدی' : 'حرفه‌ای', priceToman: index + 10 }); ids.push(product.id);
    }
    const category = (await categories.list(true)).find((item) => item.key === marker)!;
    assert.equal(category.productCount, 23); assert.equal(category.publishedCount, 22);
    assert.equal((await categories.list()).find((item) => item.key === marker)!.productCount, 22);
    assert.equal((await db.getRepository(Product).findOneByOrFail({ id: ids[0] })).categoryLabel, category.label);
    const renamed = marker + '-renamed';
    await categories.save(input(renamed, 'نام جدید ' + marker), user.id, marker);
    const changed = await db.getRepository(Product).findOneByOrFail({ id: ids[0] }); assert.equal(changed.category, renamed); assert.equal(changed.categoryLabel, 'نام جدید ' + marker);
    await assert.rejects(categories.remove(renamed, user.id));
    const query = (values: Partial<CatalogQueryDto>) => Object.assign(new CatalogQueryDto(), values);
    const page1 = await catalog.catalog(query({ category: renamed })); const page2 = await catalog.catalog(query({ category: renamed, page: 2 }));
    assert.equal(page1.total, 22); assert.equal(page1.products.length, 12); assert.equal(page2.products.length, 10);
    assert.equal(new Set([...page1.products, ...page2.products].map((item) => item.id)).size, 22);
    assert.equal((await catalog.catalog(query({ category: renamed, gift: 'true' }))).total, 11);
    assert.equal((await catalog.catalog(query({ category: renamed, mechanical: 'true', difficulty: 'beginner' }))).total, 5);
    assert.equal((await catalog.catalog(query({ category: renamed, sort: 'price-low' }))).products[0].priceToman, 10);
    assert.equal((await catalog.catalog(query({ category: renamed, page: 999 }))).page, 2);
    await categories.remove(renamed, user.id, marker + '-other');
    assert.equal(await db.getRepository(Product).countBy({ category: marker + '-other' }), 23);
    assert.equal(await db.getRepository(ProductCategory).countBy({ key: renamed }), 0);
    assert.equal((await catalog.catalog(query({ category: renamed }))).total, 0);
    assert.equal((await catalog.catalog(query({ category: marker + '-other' }))).total, 22);
    const admin = new AdminService(db.getRepository(Order), db.getRepository(SiteSetting), audit, new ConfigService(), db, undefined as never);
    const updated = await admin.updateProduct(ids[0], { giftSuitable: false }, user.id, { requestId: marker }); assert.equal(updated.giftSuitable, false);
    assert.equal((await catalog.catalog(query({ category: marker + '-other', gift: 'true' }))).total, 10);
    const empty = await categories.save(input(marker + '-empty', 'خالی ' + marker), user.id); assert.equal(empty.productCount, 0);
    await categories.remove(empty.key, user.id);
    assert.ok(await db.getRepository(AuditLog).countBy({ action: 'category.deleted', actorUserId: user.id }) >= 2);
  } finally { await runner.rollbackTransaction(); await runner.release(); await dataSource.destroy(); }
});
