import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  validateBlockerReport,
  validateCandidateAttestation,
  validateOfficialSepAttestation,
  validateProductionAttestation,
  validateSuccessfulJobs,
} from '../../scripts/task27-release-verifier.mjs';

const repository = 'redstone/redstone';
const commit = 'a'.repeat(40);
const runId = '12345';
const blockerHash = 'b'.repeat(64);
const sepHash = 'c'.repeat(64);

const runtimeJobNames = [
  'Install, Lint, Type Check, Build, Unit',
  'PostgreSQL Integration Tests',
  'Empty DB, Previous DB, Dry Run, Backup Restore',
  'Browser E2E and SEP Sandbox',
  'Release Candidate Gate',
];
const productionJobNames = [
  ...runtimeJobNames,
  'Official SEP Sandbox Evidence',
  'Protected Production Backup, Restore, Dry Run, Apply',
  'Post-deploy Health, Security, Purchase Smoke',
  'Production V1 Ready',
];
const jobs = productionJobNames.map((name) => ({ name, status: 'completed', conclusion: 'success' }));

const candidate = {
  schemaVersion: 1,
  kind: 'production-v1-release-candidate',
  repository,
  commit,
  workflowRunId: runId,
  p0OpenIssues: 0,
  blockerReportSha256: blockerHash,
  evidence: {
    frontendBuild: 'passed', backendBuild: 'passed', integrationTests: 'passed',
    e2eTests: 'passed', sepSandbox: 'passed', migration: 'passed', backupRestore: 'passed',
  },
};

const sep = {
  schemaVersion: 1,
  kind: 'official-sep-sandbox-evidence-reference',
  repository,
  commit,
  workflowRunId: runId,
  evidenceSha256: sepHash,
};

const production = {
  ...candidate,
  kind: 'production-v1-ready',
  deployedCommit: commit,
  deploymentUrl: 'https://shop.example.test',
  sepSandboxEvidenceSha256: sepHash,
  productionBackupSha256: 'd'.repeat(64),
  rollbackManifest: { status: 'recorded', sha256: 'e'.repeat(64) },
  evidence: {
    ...candidate.evidence,
    healthChecks: 'passed',
    securityHeaders: 'passed',
  },
};

test('runtime verifier accepts all required successful CI jobs', () => {
  const result = validateSuccessfulJobs(jobs, 'runtime');
  assert.equal(Object.keys(result).length, runtimeJobNames.length);
});

test('production verifier accepts commit-bound release artifacts', () => {
  assert.equal(validateBlockerReport({
    schemaVersion: 1,
    repository,
    commitSha: commit,
    openBlockerCount: 0,
    blockers: [],
  }, { repository, commit }), true);
  assert.equal(validateCandidateAttestation(candidate, { repository, commit, runId, blockerReportSha256: blockerHash }), true);
  assert.equal(validateOfficialSepAttestation(sep, { repository, commit, runId }), true);
  assert.equal(validateProductionAttestation(production, {
    repository,
    commit,
    runId,
    deploymentUrl: 'https://shop.example.test',
    blockerReportSha256: blockerHash,
    sepEvidenceSha256: sepHash,
  }), true);
});

test('runtime verifier rejects a failed required job', () => {
  const broken = jobs.map((job) => job.name === 'Browser E2E and SEP Sandbox'
    ? { ...job, conclusion: 'failure' }
    : job);
  assert.throws(() => validateSuccessfulJobs(broken, 'runtime'), /Required job did not pass/);
});

test('production verifier rejects a non-matching deployed commit', () => {
  assert.throws(() => validateProductionAttestation(
    { ...production, deployedCommit: 'f'.repeat(40) },
    {
      repository,
      commit,
      runId,
      deploymentUrl: 'https://shop.example.test',
      blockerReportSha256: blockerHash,
      sepEvidenceSha256: sepHash,
    },
  ), /deployed commit mismatch/);
});
