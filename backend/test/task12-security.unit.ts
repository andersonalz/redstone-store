import 'reflect-metadata';
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { csrfCookieOptions, sessionCookieOptions } from '../src/security/cookie/cookie-options';
import { CsrfService } from '../src/security/csrf/csrf.service';
import { OriginService } from '../src/security/origin/origin.service';
import { RateLimitService } from '../src/security/rate-limit/rate-limit.service';
import { SecurityMiddleware } from '../src/security/security.middleware';
import {
  isSepPaymentCallbackRequest,
  requestPathForSecurity,
} from '../src/security/payment-callback-path';

process.env.FRONTEND_URL = 'https://store.example.com';
process.env.COOKIE_DOMAIN = '.example.com';

function response() {
  const cookies: Array<{ name: string; value: string; options: unknown }> = [];
  return {
    cookies,
    cookie(name: string, value: string, options: unknown) { cookies.push({ name, value, options }); return this; },
    clearCookie(name: string, options: unknown) { cookies.push({ name, value: '', options }); return this; },
    setHeader() { return this; },
  };
}

function request(path: string, method = 'POST', token?: string, origin = 'https://store.example.com') {
  return {
    path, method, ip: '203.0.113.10', socket: { remoteAddress: '203.0.113.10' },
    cookies: token ? { redstone_csrf: token } : {},
    header(name: string) { return name.toLowerCase() === 'origin' ? origin : name.toLowerCase() === 'x-csrf-token' ? token : undefined; },
  };
}

test('session and CSRF cookies share COOKIE_DOMAIN and path scope', () => {
  assert.equal(sessionCookieOptions().domain, '.example.com');
  assert.equal(sessionCookieOptions().path, '/');
  assert.equal(sessionCookieOptions().httpOnly, true);
  assert.equal(csrfCookieOptions().domain, sessionCookieOptions().domain);
  assert.equal(csrfCookieOptions().path, sessionCookieOptions().path);
});

test('unsafe checkout needs both an allowed Origin and the CSRF token', () => {
  const csrf = new CsrfService();
  const middleware = new SecurityMiddleware(csrf, new OriginService(), new RateLimitService());
  const token = csrf.issue(response() as never);
  let error: unknown;
  middleware.use(request('/api/checkout') as never, response() as never, (value?: unknown) => { error = value; });
  assert.ok(error);
  error = undefined;
  middleware.use(request('/api/checkout', 'POST', token, 'https://evil.example') as never, response() as never, (value?: unknown) => { error = value; });
  assert.ok(error);
  error = undefined;
  let passed = false;
  middleware.use(request('/api/checkout', 'POST', token) as never, response() as never, (value?: unknown) => { error = value; passed = !value; });
  assert.equal(error, undefined);
  assert.equal(passed, true);
});

test('SEP callback is receivable without CSRF while payment start is rate limited', () => {
  const csrf = new CsrfService();
  const middleware = new SecurityMiddleware(csrf, new OriginService(), new RateLimitService());
  let allowed = false;
  middleware.use(request('/api/payments/sep/callback', 'POST', undefined, 'https://sep.shaparak.ir') as never, response() as never, (value?: unknown) => { allowed = !value; });
  assert.equal(allowed, true);

  // Nest middleware can observe the controller route without the global /api
  // prefix. Bank callbacks must remain public in that runtime path shape too.
  allowed = false;
  middleware.use(request('/payments/sep/callback', 'POST', undefined, 'https://sep.shaparak.ir') as never, response() as never, (value?: unknown) => { allowed = !value; });
  assert.equal(allowed, true);

  // Keep the exemption exact: similar paths must still require browser
  // Origin/CSRF protection.
  let nearMatchError: unknown;
  middleware.use(request('/payments/sep/callback/extra', 'POST', undefined, 'https://sep.shaparak.ir') as never, response() as never, (value?: unknown) => { nearMatchError = value; });
  assert.ok(nearMatchError);
  const token = csrf.issue(response() as never);
  let limited = false;
  for (let index = 0; index < 9; index += 1) middleware.use(request('/api/payments/sep/start/00000000-0000-4000-8000-000000000001', 'POST', token) as never, response() as never, (value?: unknown) => { limited ||= Boolean(value); });
  assert.equal(limited, true);
});
test('SEP callback recognition uses originalUrl when Express rewrites request.path', () => {
  const mounted = {
    originalUrl: '/api/payments/sep/callback?gateway=sep',
    url: '/',
    path: '/',
  };
  assert.equal(requestPathForSecurity(mounted as never), '/api/payments/sep/callback');
  assert.equal(isSepPaymentCallbackRequest(mounted as never), true);

  const nearMatch = {
    originalUrl: '/api/payments/sep/callback/extra',
    url: '/',
    path: '/',
  };
  assert.equal(isSepPaymentCallbackRequest(nearMatch as never), false);

  const csrf = new CsrfService();
  const middleware = new SecurityMiddleware(
    csrf,
    new OriginService(),
    new RateLimitService(),
  );
  let error: unknown;
  let passed = false;
  middleware.use(
    {
      ...mounted,
      method: 'POST',
      ip: '203.0.113.10',
      socket: { remoteAddress: '203.0.113.10' },
      cookies: {},
      header(name: string) {
        return name.toLowerCase() === 'origin'
          ? 'https://sep.shaparak.ir'
          : undefined;
      },
    } as never,
    response() as never,
    (value?: unknown) => {
      error = value;
      passed = !value;
    },
  );
  assert.equal(error, undefined);
  assert.equal(passed, true);
});
