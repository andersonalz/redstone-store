import 'reflect-metadata';
import { createIntegrationDataSource } from '../helpers/database';
import { createE2eSupportServer } from './support-api';
import { normalizeTypeOrmRows } from './typeorm-query-result';

async function bootstrap() {
  const dataSource = createIntegrationDataSource();
  await dataSource.initialize();
  const server = createE2eSupportServer({
    async query<T extends Record<string, unknown>>(
      sql: string,
      parameters?: unknown[],
    ) {
      return {
        rows: normalizeTypeOrmRows<T>(
          await dataSource.query(sql, parameters),
        ),
      };
    },
  });
  const close = async () => {
    server.close();
    await dataSource.destroy();
  };
  process.once('SIGINT', () => void close());
  process.once('SIGTERM', () => void close());
}

void bootstrap();
