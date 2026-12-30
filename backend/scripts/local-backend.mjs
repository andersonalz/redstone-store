import { PGlite } from '@electric-sql/pglite';
import { createServer } from 'node:net';
import { createRequire } from 'node:module';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';

const require = createRequire(import.meta.url);
const { fromNodeSocket } = require('pg-gateway/node');
await mkdir('.local', { recursive: true });
let config;
try { config = JSON.parse(await readFile('.local/admin.json', 'utf8')); }
catch (error) {
  if (error.code !== 'ENOENT') throw error;
  config = { email: 'admin@redstone.local', password: `Rs9${randomBytes(20).toString('hex')}`, sessionSecret: randomBytes(48).toString('hex') };
  await writeFile('.local/admin.json', JSON.stringify(config, null, 2), { mode: 0o600 });
}
const database = new PGlite('.local/database');
await database.waitReady;
const gateway = createServer(async socket => {
  await fromNodeSocket(socket, {
    auth: { method: 'trust' },
    async onMessage(data, state) { if (state.isAuthenticated) return database.execProtocolRaw(data); }
  });
});
await new Promise(resolve => gateway.listen(0, '127.0.0.1', resolve));
Object.assign(process.env, {
  NODE_ENV: 'development', PORT: '3101', DATABASE_POOL_MAX: '1', DATABASE_SSL: 'false',
  DATABASE_URL: `postgres://redstone_local:local@127.0.0.1:${gateway.address().port}/redstone_local`,
  SESSION_SECRET: config.sessionSecret, FRONTEND_URL: 'http://localhost:3000',
  FRONTEND_ORIGINS: 'http://127.0.0.1:3000', COOKIE_DOMAIN: '',
  PAYMENT_CALLBACK_BASE_URL: 'http://localhost:3101', SEP_ENABLED: 'false', ZARINPAL_ENABLED: 'false',
  ENABLE_SWAGGER: 'false', ADMIN_BOOTSTRAP_EMAIL: config.email, ADMIN_BOOTSTRAP_PASSWORD: config.password,
  RESERVATION_EXPIRY_ENABLED: 'false', PAYMENT_RECONCILIATION_ENABLED: 'false',
  PAYMENT_RECONCILIATION_AUTOKICK_ENABLED: 'false', OUTBOX_DISPATCH_ENABLED: 'false'
});
const dataSource = require('../dist/data-source').default;
await dataSource.initialize();
await dataSource.runMigrations();
await dataSource.destroy();
console.log('Independent local RedStone API on port 3101. Administrator credentials are in backend/.local/admin.json.');
const child = spawn(process.execPath, ['dist/main.js'], { env: process.env, stdio: 'inherit' });
process.on('SIGINT', () => child.kill());
process.on('SIGTERM', () => child.kill());
child.on('exit', () => process.exit());
