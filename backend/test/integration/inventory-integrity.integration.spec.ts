import { DataSource } from 'typeorm';
import { createIntegrationDataSource, resetIntegrationDatabase } from '../helpers/database';
import {
  COMMERCE_INDEX_DEFINITION_QUERY,
  COMMERCE_MOVEMENT_INDEXES,
  type ActualIndexDefinition,
  validateCommerceIndexDefinitions,
} from '../../src/orders/commerce-index-definitions';

const describeNative = process.env.NATIVE_POSTGRES_17 === 'true' ? describe : describe.skip;

describeNative('Task 24.2 native inventory integrity', () => {
  let database: DataSource;
  beforeAll(async () => { database = createIntegrationDataSource(); await database.initialize(); await database.runMigrations(); });
  afterAll(async () => { await database?.destroy(); });
  beforeEach(async () => { await resetIntegrationDatabase(database); });

  test('terminal movement uniqueness and exact index definitions hold', async () => {
    const rows = await database.query(COMMERCE_INDEX_DEFINITION_QUERY, [
      COMMERCE_MOVEMENT_INDEXES.map((value) => value.name),
    ]) as ActualIndexDefinition[];
    expect(validateCommerceIndexDefinitions(rows)).toEqual([]);
  });

  test('inspection snapshot remains repeatable while another transaction writes', async () => {
    const reader = database.createQueryRunner();
    const writer = database.createQueryRunner();
    await reader.connect(); await writer.connect();
    await reader.startTransaction('REPEATABLE READ');
    await reader.query('SET TRANSACTION READ ONLY');
    const before = await reader.query(`SELECT COUNT(*)::integer count FROM products`);
    await writer.startTransaction();
    await writer.query(`INSERT INTO products(slug,sku,title,category,category_label,price_toman,difficulty,stock,reserved_stock) VALUES('concurrent','CON-1','Concurrent','test','Test',1,'easy',1,0)`);
    await writer.commitTransaction();
    const after = await reader.query(`SELECT COUNT(*)::integer count FROM products`);
    expect(after[0].count).toBe(before[0].count);
    await reader.rollbackTransaction();
    await reader.release(); await writer.release();
  });
});
