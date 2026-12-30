import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

const commit = required('GITHUB_SHA').toLowerCase();
const attestedCommit = required('SEP_SANDBOX_ATTESTED_COMMIT').toLowerCase();
const evidenceSha256 = required('SEP_SANDBOX_EVIDENCE_SHA256').toLowerCase();
if (!/^[a-f0-9]{40}$/.test(commit)) fail('GITHUB_SHA must be a full 40-character commit SHA.');
if (attestedCommit !== commit) fail('SEP evidence belongs to a different commit.');
if (!/^[a-f0-9]{64}$/.test(evidenceSha256)) fail('SEP evidence SHA-256 is invalid.');

const report = {
  schemaVersion: 1,
  kind: 'official-sep-sandbox-evidence-reference',
  repository: required('GITHUB_REPOSITORY'),
  commit,
  evidenceSha256,
  verifiedAt: new Date().toISOString(),
  workflowRunId: process.env.GITHUB_RUN_ID || null,
};
const serialized = `${JSON.stringify(report, null, 2)}
`;
const outputPath = resolve(process.env.SEP_ATTESTATION_OUTPUT || 'official-sep-sandbox-attestation.json');
await mkdir(dirname(outputPath), { recursive: true });
await writeFile(outputPath, serialized, { encoding: 'utf8', mode: 0o600 });
const referenceSha256 = createHash('sha256').update(serialized).digest('hex');
if (process.env.GITHUB_OUTPUT) {
  await writeFile(process.env.GITHUB_OUTPUT, `sha256=${evidenceSha256}
reference_sha256=${referenceSha256}
`, { flag: 'a' });
}
process.stdout.write(`Official SEP evidence reference validated for ${commit}.
`);

function required(name) {
  const value = process.env[name]?.trim();
  if (!value) fail(`${name} is required.`);
  return value;
}
function fail(message) {
  throw new Error(`OFFICIAL_SEP_EVIDENCE_FAILED: ${message}`);
}
