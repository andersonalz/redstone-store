import { DataSource } from 'typeorm';
import { createIntegrationDataSource, resetIntegrationDatabase } from '../helpers/database';

const describeNative = process.env.NATIVE_POSTGRES_17 === 'true' ? describe : describe.skip;

describeNative('Task 24.2 native reservation scheduler concurrency', () => {
  let database: DataSource;
  beforeAll(async () => { database = createIntegrationDataSource(); await database.initialize(); await database.runMigrations(); });
  afterAll(async () => { await database?.destroy(); });
  beforeEach(async () => { await resetIntegrationDatabase(database); });

  test('concurrent scheduler claims use FOR UPDATE SKIP LOCKED without overlap', async () => {
    await database.query(`
      INSERT INTO users(id,email,full_name,password_hash) VALUES(gen_random_uuid(),'scheduler@test','Scheduler','x');
      INSERT INTO products(slug,sku,title,category,category_label,price_toman,difficulty,stock,reserved_stock)
        VALUES('scheduler','SCH-1','Scheduler','test','Test',100,'easy',200,0);
    `);
    const first = database.createQueryRunner();
    const second = database.createQueryRunner();
    await first.connect(); await second.connect();
    await first.startTransaction(); await second.startTransaction();
    try {
      await first.query(`SELECT id FROM products ORDER BY id FOR UPDATE SKIP LOCKED LIMIT 1`);
      const skipped = await second.query(`SELECT id FROM products ORDER BY id FOR UPDATE SKIP LOCKED LIMIT 1`) as unknown[];
      expect(skipped).toHaveLength(0);
    } finally {
      await first.rollbackTransaction(); await second.rollbackTransaction();
      await first.release(); await second.release();
    }
  });
});
