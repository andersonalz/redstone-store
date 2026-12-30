import dataSource from '../src/data-source';
import {
  COMMERCE_INDEX_DEFINITION_QUERY,
  COMMERCE_MOVEMENT_INDEXES,
  type ActualIndexDefinition,
  validateCommerceIndexDefinitions,
} from '../src/orders/commerce-index-definitions';
import { assertMigrationExecutionAllowed } from '../src/release/release-safety';

const LOCK_ID = 2_301_723_016;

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
    await dataSource.query('SELECT pg_advisory_lock($1)', [LOCK_ID]);
    const existing = await dataSource.query(COMMERCE_INDEX_DEFINITION_QUERY, [
      COMMERCE_MOVEMENT_INDEXES.map((value) => value.name),
    ]) as ActualIndexDefinition[];
    const wrongExisting = validateCommerceIndexDefinitions(existing).filter(
      (error) => !error.endsWith(': missing'),
    );
    if (wrongExisting.length) throw new Error(`COMMERCE_INDEX_DEFINITION_INVALID: ${wrongExisting.join(', ')}`);
    for (const definition of COMMERCE_MOVEMENT_INDEXES) {
      if (!existing.some((row) => row.index_name === definition.name)) {
        await dataSource.query(definition.createSql);
      }
    }
  } finally {
    await dataSource.query('SELECT pg_advisory_unlock($1)', [LOCK_ID]).catch(() => undefined);
    await dataSource.destroy().catch(() => undefined);
  }
}

void main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : 'Index creation failed'}\n`);
  process.exitCode = 1;
});
