import dataSource from '../data-source';
import {
  LATEST_MIGRATION_TIMESTAMP,
  migrationTimestamp,
  releaseMigrations,
  selectReleaseMigrations,
} from '../migrations';
import { assertMigrationExecutionAllowed } from './release-safety';

const ADVISORY_LOCK_ID = 2_301_723_001;

async function main(): Promise<void> {
  const dryRun = process.env.MIGRATION_DRY_RUN === 'true';
  const databaseName = assertMigrationExecutionAllowed(process.env.DATABASE_URL, {
    nodeEnvironment: process.env.NODE_ENV,
    confirmation: process.env.MIGRATION_CONFIRM,
    releaseId: process.env.RELEASE_ID,
    backupSha256: process.env.PRE_MIGRATION_BACKUP_SHA256,
    dryRun,
  });
  const selected = selectReleaseMigrations(
    releaseMigrations,
    process.env.MIGRATION_TARGET_TIMESTAMP,
  );
  const targetTimestamp = migrationTimestamp(selected.at(-1)!);
  const lockRunner = dataSource.createQueryRunner();

  await dataSource.initialize();
  await lockRunner.connect();
  try {
    await lockRunner.query('SELECT pg_advisory_lock($1)', [ADVISORY_LOCK_ID]);
    const before = await appliedMigrations();
    // Several PostgreSQL migrations intentionally opt out of transactions
    // (for example enum evolution). TypeORM rejects per-migration overrides
    // when the global mode is `all`; `each` preserves atomicity for normal
    // migrations while honoring the explicit non-transactional exceptions.
    const executed = await dataSource.runMigrations({ transaction: 'each' });
    if (await dataSource.showMigrations()) {
      throw new Error('Pending migrations remain after Migration Apply.');
    }
    const after = await appliedMigrations();
    const lastApplied = after.at(-1)?.timestamp ?? 0;
    if (lastApplied !== targetTimestamp) {
      throw new Error(
        `Migration target mismatch: expected ${targetTimestamp}, received ${lastApplied}.`,
      );
    }
    await assertRequiredTables();
    process.stdout.write(
      `${JSON.stringify({
        event: 'migration.completed',
        databaseName,
        dryRun,
        targetTimestamp,
        expectedLatestTimestamp: LATEST_MIGRATION_TIMESTAMP,
        appliedBefore: before.length,
        appliedNow: executed.map((migration) => migration.name),
        appliedAfter: after.length,
      })}\n`,
    );
  } finally {
    await lockRunner.query('SELECT pg_advisory_unlock($1)', [ADVISORY_LOCK_ID]).catch(() => undefined);
    await lockRunner.release().catch(() => undefined);
    await dataSource.destroy().catch(() => undefined);
  }
}

async function appliedMigrations(): Promise<Array<{ timestamp: number; name: string }>> {
  const [exists] = (await dataSource.query(
    "SELECT to_regclass('public.migrations') IS NOT NULL AS exists",
  )) as Array<{ exists: boolean }>;
  if (!exists?.exists) return [];
  return dataSource.query(
    'SELECT timestamp::bigint::text AS timestamp, name FROM migrations ORDER BY timestamp',
  ).then((rows: Array<{ timestamp: string; name: string }>) =>
    rows.map((row) => ({ timestamp: Number(row.timestamp), name: row.name })),
  );
}

async function assertRequiredTables(): Promise<void> {
  const required = ['users', 'products', 'orders', 'payment_transactions'];
  const rows = (await dataSource.query(
    `SELECT table_name FROM information_schema.tables
     WHERE table_schema = 'public' AND table_name = ANY($1::text[])`,
    [required],
  )) as Array<{ table_name: string }>;
  const found = new Set(rows.map((row) => row.table_name));
  const missing = required.filter((table) => !found.has(table));
  if (missing.length > 0) {
    throw new Error(`Migration validation failed; missing tables: ${missing.join(', ')}.`);
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : 'Migration failed.';
  process.stderr.write(`${message}\n`);
  process.exitCode = 1;
});
