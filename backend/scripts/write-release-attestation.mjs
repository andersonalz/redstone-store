import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

const kind = required('ATTESTATION_KIND');
const outputPath = resolve(process.env.ATTESTATION_OUTPUT || `${kind}.json`);
const commit = hex('GITHUB_SHA', 40);
const blockerReportSha256 = hex('BLOCKER_REPORT_SHA256', 64);
const p0OpenIssues = integer('P0_OPEN_ISSUES');
if (p0OpenIssues !== 0) fail('P0_OPEN_ISSUES must be zero.');

const base = {
  schemaVersion: 1,
  kind,
  repository: required('GITHUB_REPOSITORY'),
  commit,
  ref: process.env.GITHUB_REF || null,
  workflowRunId: process.env.GITHUB_RUN_ID || null,
  workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT || null,
  createdAt: new Date().toISOString(),
  p0OpenIssues,
  blockerReportSha256,
};

let document;
if (kind === 'production-v1-release-candidate') {
  document = {
    ...base,
    evidence: passed([
      'frontendBuild',
      'backendBuild',
      'integrationTests',
      'e2eTests',
      'sepSandbox',
      'migration',
      'backupRestore',
    ]),
  };
} else if (kind === 'production-v1-ready') {
  const deployedCommit = hex('DEPLOYED_COMMIT', 40);
  if (deployedCommit !== commit) fail('DEPLOYED_COMMIT must equal GITHUB_SHA.');
  document = {
    ...base,
    deployedCommit,
    deploymentUrl: httpsUrl('DEPLOYMENT_URL'),
    sepSandboxEvidenceSha256: hex('SEP_SANDBOX_EVIDENCE_SHA256', 64),
    productionBackupSha256: hex('PRODUCTION_BACKUP_SHA256', 64),
    rollbackManifest: {
      status: required('ROLLBACK_MANIFEST_STATUS'),
      sha256: hex('ROLLBACK_MANIFEST_SHA256', 64),
    },
    evidence: passed([
      'frontendBuild',
      'backendBuild',
      'integrationTests',
      'e2eTests',
      'sepSandbox',
      'migration',
      'backupRestore',
      'healthChecks',
      'securityHeaders',
    ]),
  };
  if (document.rollbackManifest.status !== 'recorded') {
    fail('ROLLBACK_MANIFEST_STATUS must be recorded.');
  }
} else {
  fail(`Unsupported ATTESTATION_KIND: ${kind}`);
}

const serialized = `${JSON.stringify(document, null, 2)}
`;
await mkdir(dirname(outputPath), { recursive: true });
await writeFile(outputPath, serialized, { encoding: 'utf8', mode: 0o600 });
const sha256 = createHash('sha256').update(serialized).digest('hex');
if (process.env.GITHUB_OUTPUT) {
  await writeFile(process.env.GITHUB_OUTPUT, `sha256=${sha256}
`, { flag: 'a' });
}
process.stdout.write(`${kind} written to ${outputPath}
SHA-256: ${sha256}
`);

function passed(names) {
  return Object.fromEntries(names.map((name) => [name, 'passed']));
}
function required(name) {
  const value = process.env[name]?.trim();
  if (!value) fail(`${name} is required.`);
  return value;
}
function integer(name) {
  const value = Number(required(name));
  if (!Number.isSafeInteger(value) || value < 0) fail(`${name} must be a non-negative integer.`);
  return value;
}
function hex(name, length) {
  const value = required(name).toLowerCase();
  if (!new RegExp(`^[a-f0-9]{${length}}$`).test(value)) fail(`${name} must be ${length} lowercase hexadecimal characters.`);
  return value;
}
function httpsUrl(name) {
  const value = required(name);
  const parsed = new URL(value);
  if (parsed.protocol !== 'https:') fail(`${name} must use HTTPS.`);
  return parsed.toString().replace(/\/$/, '');
}
function fail(message) {
  throw new Error(`RELEASE_ATTESTATION_FAILED: ${message}`);
}
