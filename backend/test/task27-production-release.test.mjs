import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';

const testDirectory = dirname(fileURLToPath(import.meta.url));
const script = resolve(testDirectory, '../scripts/write-release-attestation.mjs');
const sepEvidenceScript = resolve(testDirectory, '../scripts/validate-official-sep-evidence.mjs');
const baseEnv = {
  ...process.env,
  GITHUB_REPOSITORY: 'redstone/redstone',
  GITHUB_SHA: 'a'.repeat(40),
  GITHUB_REF: 'refs/tags/v1.0.0',
  GITHUB_RUN_ID: '123',
  GITHUB_RUN_ATTEMPT: '1',
  P0_OPEN_ISSUES: '0',
  BLOCKER_REPORT_SHA256: 'b'.repeat(64),
};

function run(env, executable = script) {
  return spawnSync(process.execPath, [executable], { env, encoding: 'utf8' });
}

const finalEnv = {
  ...baseEnv,
  ATTESTATION_KIND: 'production-v1-ready',
  DEPLOYED_COMMIT: 'a'.repeat(40),
  DEPLOYMENT_URL: 'https://shop.example.test',
  SEP_SANDBOX_EVIDENCE_SHA256: 'd'.repeat(64),
  PRODUCTION_BACKUP_SHA256: 'e'.repeat(64),
  ROLLBACK_MANIFEST_STATUS: 'recorded',
  ROLLBACK_MANIFEST_SHA256: 'f'.repeat(64),
};

test('release candidate attestation is structured and bound to a commit', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'redstone-task27-'));
  try {
    const output = join(dir, 'candidate.json');
    const result = run({ ...baseEnv, ATTESTATION_KIND: 'production-v1-release-candidate', ATTESTATION_OUTPUT: output });
    assert.equal(result.status, 0, result.stdout + result.stderr);
    const value = JSON.parse(await readFile(output, 'utf8'));
    assert.equal(value.commit, 'a'.repeat(40));
    assert.equal(value.evidence.e2eTests, 'passed');
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('production attestation records immutable backup, SEP and rollback evidence', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'redstone-task27-final-'));
  try {
    const output = join(dir, 'production.json');
    const result = run({ ...finalEnv, ATTESTATION_OUTPUT: output });
    assert.equal(result.status, 0, result.stdout + result.stderr);
    const value = JSON.parse(await readFile(output, 'utf8'));
    assert.equal(value.deployedCommit, 'a'.repeat(40));
    assert.equal(value.deploymentUrl, 'https://shop.example.test');
    assert.equal(value.sepSandboxEvidenceSha256, 'd'.repeat(64));
    assert.equal(value.productionBackupSha256, 'e'.repeat(64));
    assert.deepEqual(value.rollbackManifest, { status: 'recorded', sha256: 'f'.repeat(64) });
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('production attestation rejects a different deployed commit', () => {
  const result = run({ ...finalEnv, DEPLOYED_COMMIT: 'c'.repeat(40) });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /DEPLOYED_COMMIT must equal GITHUB_SHA/);
});

test('production attestation requires HTTPS deployment URL and immutable evidence hashes', () => {
  const result = run({ ...finalEnv, DEPLOYMENT_URL: 'http://shop.example.test' });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /DEPLOYMENT_URL must use HTTPS/);
});


test('official SEP evidence validator binds evidence to the workflow commit', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'redstone-task27-sep-'));
  try {
    const output = join(dir, 'nested', 'sep.json');
    const result = run({
      ...process.env,
      GITHUB_REPOSITORY: 'redstone/redstone',
      GITHUB_SHA: 'a'.repeat(40),
      GITHUB_RUN_ID: '123',
      SEP_SANDBOX_ATTESTED_COMMIT: 'a'.repeat(40),
      SEP_SANDBOX_EVIDENCE_SHA256: 'd'.repeat(64),
      SEP_ATTESTATION_OUTPUT: output,
    }, sepEvidenceScript);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    const value = JSON.parse(await readFile(output, 'utf8'));
    assert.equal(value.commit, 'a'.repeat(40));
    assert.equal(value.evidenceSha256, 'd'.repeat(64));
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('official SEP evidence validator rejects evidence from another commit', () => {
  const result = run({
    ...process.env,
    GITHUB_REPOSITORY: 'redstone/redstone',
    GITHUB_SHA: 'a'.repeat(40),
    SEP_SANDBOX_ATTESTED_COMMIT: 'b'.repeat(40),
    SEP_SANDBOX_EVIDENCE_SHA256: 'd'.repeat(64),
  }, sepEvidenceScript);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /SEP evidence belongs to a different commit/);
});
