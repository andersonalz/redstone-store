import { createServer } from 'node:net';
import { PGlite } from '@electric-sql/pglite';
import { createE2eSupportServer } from './support-api';
import { normalizeTypeOrmRows } from './typeorm-query-result';

const { fromNodeSocket } = require('pg-gateway/node') as {
  fromNodeSocket: (
    socket: import('node:net').Socket,
    options: {
      auth: { method: 'trust' };
      onMessage: (
        data: Uint8Array,
        state: { isAuthenticated: boolean },
      ) => Promise<Uint8Array | undefined>;
    },
  ) => Promise<unknown>;
};

async function bootstrap() {
  const database = new PGlite();
  await database.waitReady;
  const databasePort = Number(process.env.E2E_PGLITE_PORT ?? 55433);
  const gateway = createServer(async (socket) => {
    await fromNodeSocket(socket, {
      auth: { method: 'trust' },
      async onMessage(data, state) {
        if (!state.isAuthenticated) return;
        return database.execProtocolRaw(data);
      },
    });
  });
  gateway.listen(databasePort, '127.0.0.1');
  const support = createE2eSupportServer({
    async batch(sql: string) {
      await database.exec(sql);
    },
    async query<T extends Record<string, unknown>>(
      sql: string,
      parameters?: unknown[],
    ) {
      const result = await database.query(sql, parameters);
      return { rows: normalizeTypeOrmRows<T>(result.rows) };
    },
  });
  process.stdout.write(`PGlite PostgreSQL gateway ready on 127.0.0.1:${databasePort}\n`);
  const close = async () => {
    gateway.close();
    support.close();
    await database.close();
  };
  process.once('SIGINT', () => void close());
  process.once('SIGTERM', () => void close());
}

bootstrap().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
