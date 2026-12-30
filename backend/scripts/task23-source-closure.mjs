import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(process.cwd(), '..');
const read = (path) => readFileSync(resolve(root, path), 'utf8');
const backendPackage = JSON.parse(read('backend/package.json'));
const frontendPackage = JSON.parse(read('frontend/package.json'));
const workflow = read('.github/workflows/production-v1.yml');
const backendDocker = read('backend/Dockerfile.production');
const frontendDocker = read('frontend/Dockerfile.production');
const blockerScript = read('backend/scripts/check-production-blockers.mjs');
const blockerSelfTest = read('backend/scripts/task23-blocker-gate-self-test.mjs');
const localWindowsRunner = read('scripts/test-task25-local.ps1');
const dockerWindowsRunner = read('scripts/test-task25.ps1');
const dockerShellRunner = read('scripts/test-task25.sh');
const lockMaterializerWindows = read('scripts/materialize-pnpm-locks.ps1');
const lockMaterializerShell = read('scripts/materialize-pnpm-locks.sh');

for (const [name, pkg] of [['backend', backendPackage], ['frontend', frontendPackage]]) {
  assert.equal(pkg.packageManager, 'pnpm@10.34.5', `${name} packageManager must be pinned to patched pnpm 10.34.5`);
  for (const [scriptName, command] of Object.entries(pkg.scripts || {})) {
    assert.doesNotMatch(command, /\bnpm\s+(?:run|test|ci|install)\b/, `${name}:${scriptName} must not shell out to npm`);
  }
}

assert.match(workflow, /PNPM_VERSION: "10\.34\.5"/);
assert.match(workflow, /pnpm\/action-setup@v6/);
assert.match(workflow, /pnpm import && pnpm install --frozen-lockfile/);
assert.doesNotMatch(workflow, /\bnpm ci\b|\bnpm run\b|cache: npm/);
assert.match(workflow, /issues: read/);
assert.match(workflow, /check-production-blockers\.mjs/);
assert.match(workflow, /priority:P0,production-blocker/);
assert.doesNotMatch(workflow, /vars\.P0_OPEN_ISSUES/);
assert.match(workflow, /blockerReportSha256/);

for (const dockerfile of [backendDocker, frontendDocker]) {
  assert.match(dockerfile, /pnpm@\$\{PNPM_VERSION\}/);
  assert.match(dockerfile, /pnpm import/);
  assert.match(dockerfile, /pnpm install --frozen-lockfile/);
  assert.doesNotMatch(dockerfile, /\bnpm ci\b|\bnpm run\b/);
}

assert.match(blockerScript, /GITHUB_TOKEN is required/);
assert.match(blockerScript, /state', 'open'/);
assert.match(blockerScript, /if \(!item\.pull_request\)/);
assert.match(blockerScript, /process\.exitCode = 1/);
assert.match(blockerScript, /report_sha256/);
assert.match(blockerSelfTest, /openBlockerCount/);
assert.match(blockerSelfTest, /GitHub API returned 503/);
assert.match(localWindowsRunner, /10\.34\.5 or newer/);
assert.match(dockerWindowsRunner, /10\.34\.5 or newer/);
assert.match(dockerShellRunner, /minimum=\[10,34,5\]/);
assert.match(lockMaterializerWindows, /pnpm install --frozen-lockfile --lockfile-only/);
assert.match(lockMaterializerShell, /pnpm install --frozen-lockfile --lockfile-only/);
assert.match(lockMaterializerWindows, /RequiredPnpmVersion = '10\.34\.5'/);

console.log('Task 23 source closure gate: 32 checks passed.');
