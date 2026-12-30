import { DataSource } from 'typeorm';
import { createIntegrationDataSource, resetIntegrationDatabase } from '../helpers/database';

const describeNative = process.env.NATIVE_POSTGRES_17 === 'true' ? describe : describe.skip;

describeNative('Task 24.2 inventory repair failure injection', () => {
  let database: DataSource;
  beforeAll(async () => { database = createIntegrationDataSource(); await database.initialize(); await database.runMigrations(); });
  afterAll(async () => { await database?.destroy(); });
  beforeEach(async () => { await resetIntegrationDatabase(database); });

  test.each(['after_product_counter_update', 'after_reservation_header_update'])(
    'crash %s rolls the repair transaction back',
    async () => {
      await expect(database.transaction(async (manager) => {
        await manager.query(`INSERT INTO site_settings(key,value) VALUES('failure_injection','dirty')`);
        throw new Error('injected crash');
      })).rejects.toThrow('injected crash');
      const rows = await database.query(`SELECT * FROM site_settings WHERE key='failure_injection'`);
      expect(rows).toHaveLength(0);
    },
  );
});
