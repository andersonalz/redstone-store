import pg from 'pg';

const { Client } = pg;
const adminUrl = required('DATABASE_ADMIN_URL');
const databaseName = required('RELEASE_DATABASE_NAME');
const action = process.env.RELEASE_DATABASE_ACTION ?? 'create';
if (!/^redstone_(?:empty|previous|restore_test|dry_run)_gate_[a-z0-9_]+$/.test(databaseName)) {
  throw new Error('RELEASE_DATABASE_NAME is outside the release-gate namespace.');
}
if (!['create', 'reset', 'drop'].includes(action)) {
  throw new Error('RELEASE_DATABASE_ACTION must be create, reset, or drop.');
}
const quotedName = `"${databaseName}"`;
const client = new Client({ connectionString: adminUrl, ssl: false });
await client.connect();
try {
  if (action === 'reset' || action === 'drop') {
    await client.query(
      `SELECT pg_terminate_backend(pid) FROM pg_stat_activity
       WHERE datname = $1 AND pid <> pg_backend_pid()`,
      [databaseName],
    );
    await client.query(`DROP DATABASE IF EXISTS ${quotedName}`);
  }
  if (action !== 'drop') {
    await client.query(`CREATE DATABASE ${quotedName}`);
  }
  process.stdout.write(`${JSON.stringify({ event: `database.${action}`, databaseName })}\n`);
} finally {
  await client.end();
}

function required(name) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is required.`);
  return value;
}
