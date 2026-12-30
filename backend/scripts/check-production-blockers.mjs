import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

const repository = process.env.GITHUB_REPOSITORY?.trim();
const token = process.env.GITHUB_TOKEN?.trim();
const apiBase = (process.env.GITHUB_API_URL || 'https://api.github.com').replace(/\/$/, '');
const labels = (process.env.PRODUCTION_BLOCKER_LABELS || 'priority:P0,production-blocker')
  .split(',')
  .map((value) => value.trim())
  .filter(Boolean);
const reportPath = resolve(process.env.PRODUCTION_BLOCKER_REPORT || 'production-blockers.json');

function fail(message) {
  throw new Error(`PRODUCTION_BLOCKER_GATE_FAILED: ${message}`);
}

function parseRepository(value) {
  if (!value || !/^[^/]+\/[^/]+$/.test(value)) {
    fail('GITHUB_REPOSITORY must have the form owner/repository.');
  }
  const [owner, repo] = value.split('/');
  return { owner, repo };
}

async function fetchJson(url) {
  const response = await fetch(url, {
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'redstone-production-v1-gate',
    },
  });
  if (!response.ok) {
    const body = (await response.text()).slice(0, 1000);
    fail(`GitHub API returned ${response.status} for ${url}: ${body}`);
  }
  return response.json();
}

async function listOpenIssuesByLabel(owner, repo, label) {
  const collected = [];
  for (let page = 1; page <= 100; page += 1) {
    const url = new URL(`${apiBase}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/issues`);
    url.searchParams.set('state', 'open');
    url.searchParams.set('labels', label);
    url.searchParams.set('per_page', '100');
    url.searchParams.set('page', String(page));
    const items = await fetchJson(url);
    if (!Array.isArray(items)) {
      fail(`GitHub API response for label ${label} was not an array.`);
    }
    for (const item of items) {
      // The Issues API also returns pull requests. Task 23 gates repository issues.
      if (!item.pull_request) collected.push(item);
    }
    if (items.length < 100) break;
    if (page === 100) fail(`Pagination limit reached while reading label ${label}.`);
  }
  return collected;
}

async function main() {
  if (!token) fail('GITHUB_TOKEN is required; the gate is fail-closed.');
  if (labels.length === 0) fail('At least one blocker label is required.');
  const { owner, repo } = parseRepository(repository);

  const unique = new Map();
  for (const label of labels) {
    const issues = await listOpenIssuesByLabel(owner, repo, label);
    for (const issue of issues) {
      unique.set(issue.id, {
        id: issue.id,
        number: issue.number,
        title: issue.title,
        state: issue.state,
        htmlUrl: issue.html_url,
        labels: (issue.labels || []).map((entry) => typeof entry === 'string' ? entry : entry.name).filter(Boolean),
        createdAt: issue.created_at,
        updatedAt: issue.updated_at,
      });
    }
  }

  const blockers = [...unique.values()].sort((a, b) => a.number - b.number);
  const report = {
    schemaVersion: 1,
    repository,
    commitSha: process.env.GITHUB_SHA || null,
    checkedAt: new Date().toISOString(),
    labels,
    openBlockerCount: blockers.length,
    blockers,
  };
  const serialized = `${JSON.stringify(report, null, 2)}\n`;
  await mkdir(dirname(reportPath), { recursive: true });
  await writeFile(reportPath, serialized, 'utf8');
  const reportSha256 = createHash('sha256').update(serialized).digest('hex');

  if (process.env.GITHUB_OUTPUT) {
    await writeFile(process.env.GITHUB_OUTPUT, `count=${blockers.length}\nreport_sha256=${reportSha256}\n`, { flag: 'a' });
  }

  console.log(`Production blocker report: ${reportPath}`);
  console.log(`Open blocker issues: ${blockers.length}`);
  console.log(`Report SHA-256: ${reportSha256}`);
  if (blockers.length > 0) {
    for (const blocker of blockers) console.error(`#${blocker.number} ${blocker.title} ${blocker.htmlUrl}`);
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack : error);
  process.exitCode = 1;
});
