import 'reflect-metadata';
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { createZarinpalConfig } from '../src/payments/providers/zarinpal/zarinpal.config';
import { ZarinpalClient, ZarinpalClientError } from '../src/payments/providers/zarinpal/zarinpal.client';
import { normalizeZarinpalCallback } from '../src/payments/payment-callback';
import { callbackFingerprint } from '../src/payments/payment-callback-inbox.service';
import { validateEnvironment, ConfigurationValidationError } from '../src/config/environment';
import { sanitizeLog } from '../src/common/logging/safe-log';
import { hasBankEvidence } from '../src/payments/payment-attempt.service';
import { PaymentAttemptStatus } from '../src/common/enums/payment-attempt-status.enum';

const merchantId = 'a0000000-0000-4000-8000-000000000001';
const authority = `S${'0'.repeat(35)}`;
const config = () => createZarinpalConfig({ ZARINPAL_ENABLED: 'true', ZARINPAL_MERCHANT_ID: merchantId, PAYMENT_ENVIRONMENT: 'sandbox', PAYMENT_CALLBACK_BASE_URL: 'http://localhost:3001' });

test('Zarinpal sandbox and production switch API and redirect hosts together', () => {
  assert.equal(config().apiUrl, 'https://sandbox.zarinpal.com/pg/v4/payment');
  assert.equal(config().callbackUrl, 'http://localhost:3001/api/payments/zarinpal/callback');
  const production = createZarinpalConfig({ ZARINPAL_ENABLED: 'true', ZARINPAL_MERCHANT_ID: merchantId, PAYMENT_ENVIRONMENT: 'production', PAYMENT_CALLBACK_BASE_URL: 'https://redstonegroup.ir/' });
  assert.equal(production.apiUrl, 'https://payment.zarinpal.com/pg/v4/payment');
  assert.equal(production.paymentUrl, 'https://payment.zarinpal.com/pg/StartPay/');
  assert.equal(production.callbackUrl, 'https://redstonegroup.ir/api/payments/zarinpal/callback');
  assert.equal(createZarinpalConfig({}).enabled, false);
});

test('Zarinpal uses server merchant identity, explicit IRR and persisted amount', async () => {
  const originalFetch = global.fetch;
  const requests: Array<{ url: string; body: Record<string, unknown> }> = [];
  global.fetch = async (url, init) => {
    requests.push({ url: String(url), body: JSON.parse(String(init?.body)) as Record<string, unknown> });
    return Response.json({ data: { code: 100, authority }, errors: [] });
  };
  try {
    const client = new ZarinpalClient(config());
    await client.request({ amount: 1230000, currency: 'IRR', callback_url: config().callbackUrl, description: 'order', metadata: { order_id: 'ARV-1' } });
    assert.equal(requests[0].url, 'https://sandbox.zarinpal.com/pg/v4/payment/request.json');
    assert.equal(requests[0].body.merchant_id, merchantId);
    assert.equal(requests[0].body.amount, 1230000);
    assert.equal(requests[0].body.currency, 'IRR');
    assert.equal(client.paymentUrl(authority), `https://sandbox.zarinpal.com/pg/StartPay/${authority}`);
    assert.throws(() => client.paymentUrl(`A${'0'.repeat(35)}`));
    assert.throws(() => client.paymentUrl('https://attacker.test'));
  } finally { global.fetch = originalFetch; }
});

test('Verify accepts 100 and already verified 101, never other business codes', async () => {
  const originalFetch = global.fetch;
  try {
    for (const code of [100, 101]) {
      global.fetch = async (_url, init) => {
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        assert.equal(body.amount, 10000);
        assert.equal(body.authority, authority);
        return Response.json({ data: { code, ref_id: 201 } });
      };
      assert.equal((await new ZarinpalClient(config()).verify(authority, 10000)).data.code, code);
    }
    global.fetch = async () => Response.json({ data: {}, errors: { code: -50, message: 'amount mismatch' } });
    await assert.rejects(new ZarinpalClient(config()).verify(authority, 10000), (error: unknown) => error instanceof ZarinpalClientError && error.code === 'ZARINPAL_-50' && !error.transient);
  } finally { global.fetch = originalFetch; }
});

test('timeouts, HTTP 429 and invalid JSON remain recoverable', async () => {
  const originalFetch = global.fetch;
  try {
    global.fetch = async () => Response.json({}, { status: 429 });
    await assert.rejects(new ZarinpalClient(config()).inquiry(authority), (error: unknown) => error instanceof ZarinpalClientError && error.transient);
    global.fetch = async () => new Response('invalid');
    await assert.rejects(new ZarinpalClient(config()).inquiry(authority), (error: unknown) => error instanceof ZarinpalClientError && error.code === 'ZARINPAL_INVALID_RESPONSE' && error.transient);
    global.fetch = async (_url, init) => new Promise<Response>((_resolve, reject) => init!.signal!.addEventListener('abort', () => reject(new Error('aborted'))));
    await assert.rejects(new ZarinpalClient({ ...config(), timeoutMs: 10 }).inquiry(authority), (error: unknown) => error instanceof ZarinpalClientError && error.code === 'ZARINPAL_TIMEOUT');
  } finally { global.fetch = originalFetch; }
});

test('callback accepts only a bounded Authority and never a browser order binding', () => {
  const payload = { method: 'GET', query: { Authority: authority, Status: 'NOK', ResNum: 'victim-order', amount: '1' }, body: {} };
  assert.deepEqual(normalizeZarinpalCallback(payload), { token: authority, status: 'NOK', state: '', terminalId: '', amountRial: '', orderNumber: '', referenceNumber: '', rrn: '', traceNumber: '' });
  assert.equal(normalizeZarinpalCallback({ ...payload, query: { Authority: [authority] } }).token, '');
  assert.notEqual(callbackFingerprint(payload, 'sep'), callbackFingerprint(payload, 'zarinpal'));
});

test('startup rejects production sandbox, missing merchant and invalid merchant UUID', () => {
  const base = { NODE_ENV: 'test', DATABASE_URL: 'postgresql://user:password@localhost/test', FRONTEND_URL: 'http://localhost:3000', SESSION_SECRET: 'test-session-secret-with-over-32-characters', SEP_ENABLED: 'false', ZARINPAL_ENABLED: 'true', ZARINPAL_MERCHANT_ID: merchantId, PAYMENT_ENVIRONMENT: 'sandbox', PAYMENT_CALLBACK_BASE_URL: 'http://localhost:3001' };
  assert.equal(validateEnvironment(base).ZARINPAL_ENABLED, 'true');
  for (const change of [{ ZARINPAL_MERCHANT_ID: '' }, { ZARINPAL_MERCHANT_ID: 'invalid' }, { PAYMENT_ENVIRONMENT: 'invalid' }, { PAYMENT_DEFAULT_GATEWAY: 'invalid' }]) {
    assert.throws(() => validateEnvironment({ ...base, ...change }), ConfigurationValidationError);
  }
  assert.throws(() => validateEnvironment({ ...base, NODE_ENV: 'production', DATABASE_URL: 'postgresql://user:strong-password@postgres/test', DATABASE_PRIVATE_NETWORK: 'true', DATABASE_SSL: 'false', FRONTEND_URL: 'https://store.test', PAYMENT_CALLBACK_BASE_URL: 'https://store.test' }), /sandbox/);
});

test('only server-confirmed no-charge evidence permits release with an Authority', () => {
  const attempt = { status: PaymentAttemptStatus.FAILED_CONFIRMED, gatewayToken: authority, referenceNumber: null, callbackReceivedAt: new Date(), lastErrorCode: 'BROWSER_NOK' };
  assert.equal(hasBankEvidence(attempt), true);
  assert.equal(hasBankEvidence({ ...attempt, lastErrorCode: 'ZARINPAL_FAILED_CONFIRMED' }), false);
});

test('merchant ID is recursively redacted and removed from log strings', () => {
  const previous = process.env.ZARINPAL_MERCHANT_ID;
  process.env.ZARINPAL_MERCHANT_ID = merchantId;
  try {
    const sanitized = JSON.stringify(sanitizeLog({ nested: { merchant_id: merchantId, Authority: authority }, message: `configured ${merchantId}`, url: `/api/payments/zarinpal/callback?Authority=${authority}&Status=OK` }));
    assert.equal(sanitized.includes(merchantId), false);
    assert.equal(sanitized.includes(authority), false);
    assert.equal(sanitized.includes('Status=OK'), true);
  }
  finally { if (previous === undefined) delete process.env.ZARINPAL_MERCHANT_ID; else process.env.ZARINPAL_MERCHANT_ID = previous; }
});
