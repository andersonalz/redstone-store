import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawn } from 'node:child_process';

const gatePath = resolve('scripts/check-production-blockers.mjs');

function runGate({ apiBase, reportPath }) {
  return new Promise((resolveRun) => {
    const child = spawn(process.execPath, [gatePath], {
      cwd: process.cwd(),
      env: {
        ...process.env,
        GITHUB_TOKEN: 'task23-self-test-token',
        GITHUB_REPOSITORY: 'redstone/self-test',
        GITHUB_API_URL: apiBase,
        GITHUB_SHA: '0123456789abcdef0123456789abcdef01234567',
        PRODUCTION_BLOCKER_REPORT: reportPath,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('close', (code) => resolveRun({ code, stdout, stderr }));
  });
}

async function withServer(handler, execute) {
  const server = createServer(handler);
  await new Promise((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  try {
    return await execute(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise((resolveClose, rejectClose) => server.close((error) => error ? rejectClose(error) : resolveClose()));
  }
}

const tempRoot = await mkdtemp(join(tmpdir(), 'redstone-task23-blockers-'));
try {
  await withServer((request, response) => {
    const url = new URL(request.url, 'http://localhost');
    assert.equal(request.headers.authorization, 'Bearer task23-self-test-token');
    const label = url.searchParams.get('labels');
    response.setHeader('content-type', 'application/json');
    if (label === 'priority:P0') {
      response.end(JSON.stringify([{ id: 1, number: 8, title: 'P0 issue', state: 'open', html_url: 'https://example.test/8', labels: [{ name: 'priority:P0' }], created_at: '2026-08-01T00:00:00Z', updated_at: '2026-08-02T00:00:00Z' }]));
      return;
    }
    if (label === 'production-blocker') {
      response.end(JSON.stringify([
        { id: 1, number: 8, title: 'P0 issue', state: 'open', html_url: 'https://example.test/8', labels: [{ name: 'priority:P0' }, { name: 'production-blocker' }], created_at: '2026-08-01T00:00:00Z', updated_at: '2026-08-02T00:00:00Z' },
        { id: 2, number: 9, title: 'Pull request', state: 'open', html_url: 'https://example.test/9', labels: [{ name: 'production-blocker' }], pull_request: { url: 'https://api.example.test/pulls/9' }, created_at: '2026-08-01T00:00:00Z', updated_at: '2026-08-02T00:00:00Z' },
      ]));
      return;
    }
    response.end('[]');
  }, async (apiBase) => {
    const reportPath = join(tempRoot, 'blocked.json');
    const result = await runGate({ apiBase, reportPath });
    assert.equal(result.code, 1, result.stdout + result.stderr);
    const report = JSON.parse(await readFile(reportPath, 'utf8'));
    assert.equal(report.openBlockerCount, 1);
    assert.deepEqual(report.blockers.map((issue) => issue.number), [8]);
  });

  await withServer((_request, response) => {
    response.setHeader('content-type', 'application/json');
    response.end('[]');
  }, async (apiBase) => {
    const reportPath = join(tempRoot, 'clear.json');
    const result = await runGate({ apiBase, reportPath });
    assert.equal(result.code, 0, result.stdout + result.stderr);
    const report = JSON.parse(await readFile(reportPath, 'utf8'));
    assert.equal(report.openBlockerCount, 0);
  });

  await withServer((_request, response) => {
    response.statusCode = 503;
    response.end('unavailable');
  }, async (apiBase) => {
    const result = await runGate({ apiBase, reportPath: join(tempRoot, 'api-error.json') });
    assert.equal(result.code, 1);
    assert.match(result.stderr, /GitHub API returned 503/);
  });

  console.log('Task 23 blocker gate self-test: 3 scenarios passed.');
} finally {
  await rm(tempRoot, { recursive: true, force: true });
}
