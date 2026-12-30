import pg from 'pg';

const { Client } = pg;
const databaseUrl = process.env.DATABASE_URL?.trim();
if (!databaseUrl) throw new Error('DATABASE_URL is required.');
const client = new Client({ connectionString: databaseUrl, ssl: false });
await client.connect();
try {
  const counts = {};
  for (const table of ['users', 'products', 'orders', 'payment_transactions']) {
    const result = await client.query(`SELECT COUNT(*)::integer AS count FROM ${table}`);
    counts[table] = result.rows[0].count;
    if (counts[table] < 1) throw new Error(`${table} fixture was not preserved.`);
  }
  const sessions = await client.query('SELECT COUNT(*)::integer AS count FROM sessions');
  if (sessions.rows[0].count !== 0) {
    throw new Error('Production secret hardening must invalidate legacy sessions.');
  }
  const secureSettings = await client.query(
    "SELECT to_regclass('public.secure_settings') IS NULL AS removed",
  );
  if (!secureSettings.rows[0].removed) {
    throw new Error('Legacy secure_settings table must be removed.');
  }
  process.stdout.write(
    `${JSON.stringify({ event: 'migration.preservation.passed', counts, sessions: 0, secureSettingsRemoved: true })}\n`,
  );
} finally {
  await client.end();
}
