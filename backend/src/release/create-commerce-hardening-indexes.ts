import dataSource from '../data-source';
import { assertMigrationExecutionAllowed } from './release-safety';

const ADVISORY_LOCK_ID = 2_301_723_015;

async function main(): Promise<void> {
  assertMigrationExecutionAllowed(process.env.DATABASE_URL, {
    nodeEnvironment: process.env.NODE_ENV,
    confirmation: process.env.MIGRATION_CONFIRM,
    releaseId: process.env.RELEASE_ID,
    backupSha256: process.env.PRE_MIGRATION_BACKUP_SHA256,
    dryRun: process.env.MIGRATION_DRY_RUN === 'true',
  });
  await dataSource.initialize();
  try {
    await dataSource.query('SELECT pg_advisory_lock($1)', [ADVISORY_LOCK_ID]);
    const conflicts = (await dataSource.query(`
      SELECT reservation_line_id
      FROM inventory_movements
      WHERE reservation_line_id IS NOT NULL AND type IN ('commit', 'release')
      GROUP BY reservation_line_id
      HAVING COUNT(*) > 1
      LIMIT 1
    `)) as Array<{ reservation_line_id: string }>;
    if (conflicts.length > 0) {
      throw new Error(
        'Cannot build terminal movement index: commit/release conflict requires manual review.',
      );
    }
    await dataSource.query(`
      CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS
        ux_inventory_movement_terminal_transition
      ON inventory_movements (reservation_line_id)
      WHERE reservation_line_id IS NOT NULL AND type IN ('commit', 'release')
    `);
    await dataSource.query(`
      CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS
        ux_inventory_movement_reserve
      ON inventory_movements (reservation_line_id)
      WHERE reservation_line_id IS NOT NULL AND type = 'reserve'
    `);
    process.stdout.write('Commerce hardening indexes are ready.\n');
  } finally {
    await dataSource
      .query('SELECT pg_advisory_unlock($1)', [ADVISORY_LOCK_ID])
      .catch(() => undefined);
    await dataSource.destroy().catch(() => undefined);
  }
}

main().catch((error: unknown) => {
  process.stderr.write(
    `${error instanceof Error ? error.message : 'Index preparation failed.'}\n`,
  );
  process.exitCode = 1;
});
