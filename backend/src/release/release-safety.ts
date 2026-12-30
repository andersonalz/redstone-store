export type MigrationExecutionContext = {
  nodeEnvironment?: string;
  confirmation?: string;
  releaseId?: string;
  backupSha256?: string;
  dryRun?: boolean;
};

export function databaseNameFromUrl(value: string | undefined): string {
  if (!value?.trim()) throw new Error('DATABASE_URL is required.');
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error('DATABASE_URL must be a valid PostgreSQL URL.');
  }
  if (!['postgres:', 'postgresql:'].includes(parsed.protocol)) {
    throw new Error('DATABASE_URL must use the PostgreSQL protocol.');
  }
  const name = decodeURIComponent(parsed.pathname.replace(/^\//, '')).trim();
  if (!name) throw new Error('DATABASE_URL must include a database name.');
  return name;
}

export function assertMigrationExecutionAllowed(
  databaseUrl: string | undefined,
  context: MigrationExecutionContext,
): string {
  const databaseName = databaseNameFromUrl(databaseUrl);
  if (['postgres', 'template0', 'template1'].includes(databaseName)) {
    throw new Error(`Refusing migrations against maintenance database ${databaseName}.`);
  }

  if (context.dryRun) {
    if (!/(^|_)dry_run(_|$)/.test(databaseName)) {
      throw new Error('Dry-run database name must contain dry_run.');
    }
    if (context.confirmation !== 'APPLY_DRY_RUN') {
      throw new Error('MIGRATION_CONFIRM=APPLY_DRY_RUN is required.');
    }
    return databaseName;
  }

  if (context.nodeEnvironment === 'production') {
    if (context.confirmation !== 'APPLY_PRODUCTION') {
      throw new Error('MIGRATION_CONFIRM=APPLY_PRODUCTION is required.');
    }
    if (!context.releaseId?.trim()) {
      throw new Error('RELEASE_ID is required for Production migration.');
    }
    if (!/^[a-f0-9]{64}$/.test(context.backupSha256 ?? '')) {
      throw new Error('A verified PRE_MIGRATION_BACKUP_SHA256 is required.');
    }
  } else if (context.confirmation !== 'APPLY_TEST') {
    throw new Error('MIGRATION_CONFIRM=APPLY_TEST is required outside Production.');
  }
  return databaseName;
}
