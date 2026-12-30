import { createIntegrationDataSource } from './database';

export default async function globalSetup(): Promise<void> {
  const dataSource = createIntegrationDataSource();
  await dataSource.initialize();
  try {
    await dataSource.query('DROP SCHEMA public CASCADE');
    await dataSource.query(
      'CREATE SCHEMA public AUTHORIZATION CURRENT_USER',
    );
    await dataSource.runMigrations({ transaction: 'each' });
  } finally {
    await dataSource.destroy();
  }
}
