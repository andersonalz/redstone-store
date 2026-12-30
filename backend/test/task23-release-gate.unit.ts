import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import {
  assertMigrationExecutionAllowed,
  databaseNameFromUrl,
} from '../src/release/release-safety';
import {
  PREVIOUS_MIGRATION_TIMESTAMP,
  releaseMigrations,
  selectReleaseMigrations,
} from '../src/migrations';

test('extracts an encoded PostgreSQL database name without exposing credentials', () => {
  assert.equal(
    databaseNameFromUrl('postgresql://user:secret@db.example/redstone%5Fv1'),
    'redstone_v1',
  );
});

test('refuses maintenance databases', () => {
  assert.throws(
    () =>
      assertMigrationExecutionAllowed('postgres://user:secret@db/postgres', {
        confirmation: 'APPLY_TEST',
      }),
    /maintenance database/,
  );
});

test('Production Apply requires release id and verified backup hash', () => {
  assert.throws(
    () =>
      assertMigrationExecutionAllowed('postgres://user:secret@db/redstone', {
        nodeEnvironment: 'production',
        confirmation: 'APPLY_PRODUCTION',
        releaseId: 'v1.0.0',
      }),
    /verified PRE_MIGRATION_BACKUP_SHA256/,
  );
  assert.equal(
    assertMigrationExecutionAllowed('postgres://user:secret@db/redstone', {
      nodeEnvironment: 'production',
      confirmation: 'APPLY_PRODUCTION',
      releaseId: 'v1.0.0',
      backupSha256: 'a'.repeat(64),
    }),
    'redstone',
  );
});

test('dry run is isolated by database name and explicit confirmation', () => {
  assert.throws(
    () =>
      assertMigrationExecutionAllowed('postgres://user:secret@db/redstone', {
        dryRun: true,
        confirmation: 'APPLY_DRY_RUN',
      }),
    /must contain dry_run/,
  );
  assert.equal(
    assertMigrationExecutionAllowed('postgres://user:secret@db/redstone_dry_run_1', {
      dryRun: true,
      confirmation: 'APPLY_DRY_RUN',
    }),
    'redstone_dry_run_1',
  );
});

test('previous-version migration set is deterministic', () => {
  const selected = selectReleaseMigrations(
    releaseMigrations,
    String(PREVIOUS_MIGRATION_TIMESTAMP),
  );
  assert.equal(selected.length, releaseMigrations.length - 1);
  assert.throws(
    () => selectReleaseMigrations(releaseMigrations, '1722200000099'),
    /Unknown MIGRATION_TARGET_TIMESTAMP/,
  );
});

test('integration runner refuses a false-green Jest result', () => {
  const runner = readFileSync(
    resolve(process.cwd(), 'scripts/run-integration-tests.mjs'),
    'utf8',
  );
  assert.match(runner, /report\.numFailedTests > 0/);
  assert.match(runner, /report\.numFailedTestSuites > 0/);
  assert.match(runner, /report\.success !== true/);
});

test('final Production V1 attestation is downstream of external financial and operational gates', () => {
  const workflow = readFileSync(
    resolve(process.cwd(), '../.github/workflows/production-v1.yml'),
    'utf8',
  );
  const finalGate = workflow.slice(workflow.indexOf('  production_v1_ready:'));
  assert.match(finalGate, /official_sep_sandbox_attestation/);
  assert.match(finalGate, /production_db_apply/);
  assert.match(finalGate, /post_deploy_smoke/);
  assert.match(finalGate, /productionBackupSha256/);
  assert.match(finalGate, /healthChecks/);
});

test('release gate uses pnpm frozen installs and queries GitHub blockers directly', () => {
  const workflow = readFileSync(
    resolve(process.cwd(), '../.github/workflows/production-v1.yml'),
    'utf8',
  );
  assert.match(workflow, /PNPM_VERSION: "10\.34\.5"/);
  assert.match(workflow, /pnpm\/action-setup@v6/);
  assert.match(workflow, /pnpm import && pnpm install --frozen-lockfile/);
  assert.doesNotMatch(workflow, /\bnpm ci\b|\bnpm run\b|vars\.P0_OPEN_ISSUES/);
  assert.match(workflow, /check-production-blockers\.mjs/);
  assert.match(workflow, /issues: read/);
  assert.match(workflow, /blockerReportSha256/);
});

test('production blocker gate is fail-closed and excludes pull requests', () => {
  const source = readFileSync(
    resolve(process.cwd(), 'scripts/check-production-blockers.mjs'),
    'utf8',
  );
  assert.match(source, /GITHUB_TOKEN is required/);
  assert.match(source, /state', 'open'/);
  assert.match(source, /if \(!item\.pull_request\)/);
  assert.match(source, /process\.exitCode = 1/);
  assert.match(source, /report_sha256/);
});
