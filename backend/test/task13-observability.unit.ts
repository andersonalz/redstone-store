import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { RequestIdMiddleware } from '../src/common/logging/request-id.middleware';
import { sanitizeLog } from '../src/common/logging/safe-log';
import { HealthController } from '../src/health/health.controller';

test('request ID is attached to every response and accepts only a safe supplied value', () => {
  const headers: Record<string, string> = {};
  const response = { once() {}, setHeader(name: string, value: string) { headers[name] = value; } };
  const middleware = new RequestIdMiddleware();
  let proceeded = false;
  middleware.use({ header: () => undefined } as never, response as never, () => { proceeded = true; });
  assert.equal(proceeded, true);
  assert.match(headers['X-Request-Id'], /^[0-9a-f-]{36}$/);
  middleware.use({ header: () => 'trusted-request-123' } as never, response as never, () => undefined);
  assert.equal(headers['X-Request-Id'], 'trusted-request-123');
});

test('sensitive SEP values are redacted before structured logging or audit storage', () => {
  assert.deepEqual(sanitizeLog({ sep_terminal_id: '111', token: 'abc', provider: 'sep', amountRial: '1000' }), { sep_terminal_id: '[REDACTED]', token: '[REDACTED]', provider: 'sep', amountRial: '1000' });
});

test('readiness returns 503 when PostgreSQL is unavailable while liveness stays up', async () => {
  const healthy = new HealthController({ query: async () => [{ '?column?': 1 }] } as never);
  assert.deepEqual(healthy.live(), { status: 'ok' });
  assert.deepEqual(await healthy.ready(), { status: 'ok', database: 'up' });
  const unhealthy = new HealthController({ query: async () => { throw new Error('database down'); } } as never);
  await assert.rejects(() => unhealthy.ready(), (error: unknown) => Boolean(error && typeof error === 'object' && 'getStatus' in error && (error as { getStatus(): number }).getStatus() === 503));
});


test('request completion logs actual failure status exactly once', () => {
  const listeners: Record<string, () => void> = {};
  const middleware = new RequestIdMiddleware();
  const entries: string[] = [];
  (middleware as unknown as { logger: unknown }).logger = { error: (entry: string) => entries.push(entry) };
  const request = { header: () => undefined, method: 'GET', path: '/api/test' };
  const response = { statusCode: 503, writableFinished: true, setHeader() {}, once(name: string, callback: () => void) { listeners[name] = callback; } };
  middleware.use(request as never, response as never, () => undefined);
  listeners.finish();
  listeners.close();
  assert.equal(entries.length, 1);
  assert.equal(JSON.parse(entries[0]).status, 503);
  assert.equal(JSON.parse(entries[0]).event, 'http.request.completed');
});
