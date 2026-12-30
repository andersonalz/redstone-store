import { DataSource } from 'typeorm';
import { createIntegrationDataSource } from '../helpers/database';

const describeNative = process.env.NATIVE_POSTGRES_17 === 'true' ? describe : describe.skip;

describeNative('Task 24.2 native order snapshot trigger', () => {
  let database: DataSource;
  beforeAll(async () => { database = createIntegrationDataSource(); await database.initialize(); await database.runMigrations(); });
  afterAll(async () => { await database?.destroy(); });

  test('database exposes immutable order-item trigger', async () => {
    const rows = await database.query(`
      SELECT tgname FROM pg_trigger
      WHERE tgrelid='order_items'::regclass AND NOT tgisinternal
        AND tgname='trg_order_items_immutable_checkout_snapshot'
    `) as Array<{ tgname: string }>;
    expect(rows).toEqual([{ tgname: 'trg_order_items_immutable_checkout_snapshot' }]);
  });
});
