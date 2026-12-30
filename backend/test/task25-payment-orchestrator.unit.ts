import 'reflect-metadata';
import { strict as assert } from 'node:assert';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import type { QueryRunner } from 'typeorm';
import { InventoryReservationStatus } from '../src/common/enums/inventory-reservation-status.enum';
import { OrderStatus } from '../src/common/enums/order-status.enum';
import { PaymentAttemptStatus } from '../src/common/enums/payment-attempt-status.enum';
import { PaymentIntentStatus } from '../src/common/enums/payment-intent-status.enum';
import { OrderPaymentStatus } from '../src/common/enums/payment-status.enum';
import type { Order, OutboxEvent, PaymentTransaction } from '../src/entities/entities';
import { releaseMigrations } from '../src/migrations';
import { PaymentOrchestrator1722200000017 } from '../src/migrations/1722200000017-payment-orchestrator';
import { PaymentOrchestratorHardening1722200000018 } from '../src/migrations/1722200000018-payment-orchestrator-hardening';
import { CommerceCoreClosure1722200000019 } from '../src/migrations/1722200000019-commerce-core-closure';
import { PaymentOrchestratorClosure1722200000020 } from '../src/migrations/1722200000020-payment-orchestrator-closure';
import { aggregatePaymentState, hasBankEvidence, isBankResolutionPending, type PaymentAttemptService } from '../src/payments/payment-attempt.service';
import {
  callbackFromReceipt,
  classifySepReceipt,
  MAX_TOKEN_ATTEMPTS,
  PaymentReconciliationProcessor,
  validateReceiptBinding,
} from '../src/payments/payment-reconciliation.processor';
import { paymentStatusFromIntent } from '../src/payments/payment-intent.service';
import { callbackFingerprint } from '../src/payments/payment-callback-inbox.service';
import { isOrderFinalizable, validateSepFinalization } from '../src/payments/payment-finalization.service';
import { paymentRetryAt, PAYMENT_RETRY_DELAYS_MS } from '../src/payments/payment-retry';
import { sepPaymentOperationKey } from '../src/payments/payment-operation-key';
import { isSuccessfulReverse } from '../src/payments/payment-reverse.service';
import { PaymentsService, type RawSepCallbackPayload } from '../src/payments/payments.service';
import { OutboxPublisher } from '../src/outbox/outbox.publisher';
import type { SepClient } from '../src/payments/providers/sep/sep.client';
import type { SepConfig } from '../src/payments/providers/sep/sep.config';
import { SepClientError, type SepVerifyResponse } from '../src/payments/providers/sep/sep.types';
import { isTransientSepErrorCode } from '../src/payments/sep-error';

const runnerFor = (database: PGlite) => ({
  query: (sql: string) => database.exec(sql),
}) as unknown as QueryRunner;

test('Task 25 state machines expose every required intent and attempt state', () => {
  assert.deepEqual(new Set(Object.values(PaymentIntentStatus)), new Set([
    'requires_payment', 'processing', 'succeeded', 'canceled', 'expired',
    'reverse_pending', 'reversed', 'financial_review', 'refunded',
  ]));
  for (const value of [
    'created', 'token_requesting', 'token_ready', 'redirected',
    'callback_received', 'verify_pending', 'verifying',
    'verify_retry_pending', 'succeeded', 'failed_confirmed',
    'canceled_confirmed', 'expired', 'reverse_pending',
    'reverse_retry_pending', 'reversed', 'manual_review',
  ]) assert.ok(Object.values(PaymentAttemptStatus).includes(value as PaymentAttemptStatus));
});

test('network, timeout, rate-limit and SEP 5xx errors are transient', () => {
  for (const code of [
    'SEP_TOKEN_REQUEST_TIMEOUT', 'SEP_VERIFY_NETWORK_ERROR',
    'SEP_VERIFY_HTTP_429', 'SEP_VERIFY_HTTP_500', 'SEP_UNAVAILABLE',
  ]) assert.equal(isTransientSepErrorCode(code), true);
  for (const code of ['SEP_TOKEN_INVALID_MERCHANT', 'SEP_TOKEN_AMOUNT_REJECTED']) {
    assert.equal(isTransientSepErrorCode(code), false);
  }
});

test('retry backoff is exactly 1m, 5m, 15m and 1h', () => {
  const now = new Date('2026-08-01T12:00:00.000Z');
  assert.deepEqual(
    [1, 2, 3, 4].map((count) => paymentRetryAt(count, now).getTime() - now.getTime()),
    [...PAYMENT_RETRY_DELAYS_MS],
  );
});

test('reconciliation wakeups are not lost while a cycle is already running', async () => {
  const previous = process.env.PAYMENT_RECONCILIATION_AUTOKICK_ENABLED;
  process.env.PAYMENT_RECONCILIATION_AUTOKICK_ENABLED = 'true';
  const processor = new PaymentReconciliationProcessor(
    null as never,
    null as never,
    null as never,
    null as never,
    null as never,
    null as never,
    null as never,
    null as never,
    null as never,
  );
  try {
    let cycles = 0;
    (processor as unknown as {
      runCycle: () => Promise<{ callbacks: number; attempts: number; resolutions: number }>;
    }).runCycle = async () => {
      cycles += 1;
      if (cycles === 1) processor.kick();
      return { callbacks: 1, attempts: 0, resolutions: 0 };
    };

    const result = await processor.runOnce();
    assert.equal(cycles, 2);
    assert.deepEqual(result, { callbacks: 2, attempts: 0, resolutions: 0 });
  } finally {
    await processor.onModuleDestroy();
    if (previous === undefined) {
      delete process.env.PAYMENT_RECONCILIATION_AUTOKICK_ENABLED;
    } else {
      process.env.PAYMENT_RECONCILIATION_AUTOKICK_ENABLED = previous;
    }
  }
});

test('callback fingerprint is stable across object key order and changes with bank facts', () => {
  const first: RawSepCallbackPayload = {
    method: 'POST', query: {}, body: { Token: 'token-1', Status: '2', RefNum: 'ref-1' },
  };
  const reordered: RawSepCallbackPayload = {
    method: 'POST', query: {}, body: { RefNum: 'ref-1', Status: '2', Token: 'token-1' },
  };
  assert.equal(callbackFingerprint(first), callbackFingerprint(reordered));
  assert.notEqual(callbackFingerprint(first), callbackFingerprint({
    ...first, body: { ...first.body, RefNum: 'ref-2' },
  }));
});

test('server-to-server success overrides a failed browser callback', () => {
  const order = paymentOrder();
  const attempt = paymentAttempt(order);
  assert.doesNotThrow(() => validateSepFinalization({
    transaction: attempt,
    order,
    callback: callback({ state: 'Failed', status: '3' }),
    verify: verify(),
    now: new Date('2026-08-01T12:00:00.000Z'),
  }));
});

test('Verify rejects an effective SEP amount mismatch', () => {
  const order = paymentOrder();
  const attempt = paymentAttempt(order);
  const response = verify();
  response.TransactionDetail!.AffectiveAmount = 1_199_999;
  assert.throws(
    () => validateSepFinalization({
      transaction: attempt,
      order,
      callback: callback(),
      verify: response,
      now: new Date('2026-08-01T12:00:00.000Z'),
    }),
    (error: unknown) => error instanceof Error && error.message.includes('مبلغ'),
  );
});

test('server receipt binds Token, ResNum, terminal and amount to the attempt', () => {
  const order = paymentOrder();
  const attempt = paymentAttempt(order);
  const receipt = {
    State: 'OK', Status: 2, TerminalId: 15445928, Token: 'token-1',
    RefNum: 'ref-1', ResNum: order.orderNumber, TraceNo: 'trace-1',
    Amount: 1_200_000, AffectiveAmount: 1_200_000, Rrn: 'rrn-1',
  };
  assert.equal(validateReceiptBinding(attempt, receipt), null);
  assert.equal(validateReceiptBinding(attempt, { ...receipt, Token: 'other' }), 'SEP_RECEIPT_TOKEN_MISMATCH');
  assert.equal(validateReceiptBinding(attempt, { ...receipt, ResNum: 'OTHER' }), 'SEP_RECEIPT_ORDER_MISMATCH');
  assert.equal(validateReceiptBinding(attempt, {
    ...receipt, State: 'Failed', Status: 3, RefNum: null, ResNum: 'OTHER',
  }), 'SEP_RECEIPT_ORDER_MISMATCH');
  assert.equal(validateReceiptBinding(attempt, {
    ...receipt, State: 'CanceledByUser', Status: 1, RefNum: null, Amount: 1_200_001,
  }), 'SEP_RECEIPT_AMOUNT_MISMATCH');
  assert.equal(classifySepReceipt(receipt), 'success');
  assert.equal(classifySepReceipt({ ...receipt, Status: 1, State: 'OK' }), 'unknown');
  assert.equal(classifySepReceipt({ ...receipt, Status: 0, State: 'InProgress' }), 'in_progress');
  assert.equal(callbackFromReceipt(receipt).orderNumber, order.orderNumber);
});

test('bank evidence is consistent for release decisions', () => {
  assert.equal(hasBankEvidence({ status: PaymentAttemptStatus.TOKEN_READY, gatewayToken: 'token-1' }), true);
  assert.equal(hasBankEvidence({ status: PaymentAttemptStatus.CALLBACK_RECEIVED, callbackReceivedAt: new Date() }), true);
  assert.equal(hasBankEvidence({
    status: PaymentAttemptStatus.FAILED_CONFIRMED,
    gatewayToken: 'token-1',
    referenceNumber: null,
    lastErrorCode: 'SEP_FAILED_CONFIRMED',
  }), false);
  assert.equal(hasBankEvidence({
    status: PaymentAttemptStatus.FAILED_CONFIRMED,
    gatewayToken: 'legacy-token',
    referenceNumber: null,
    callbackReceivedAt: new Date(),
    lastErrorCode: 'LEGACY_BROWSER_FAILURE',
  }), true);
  assert.equal(hasBankEvidence({ status: PaymentAttemptStatus.EXPIRED, gatewayToken: null, lastErrorCode: 'SEP_RECEIPT_NO_CHARGE_CONFIRMED' }), false);
});

test('payment_resolution_required remains finalizable while held reservation is intact', () => {
  const order = paymentOrder({
    status: OrderStatus.PAYMENT_RESOLUTION_REQUIRED,
    reservationExpiresAt: new Date('2026-08-01T11:00:00.000Z'),
  });
  assert.equal(isOrderFinalizable(order, new Date('2026-08-01T12:00:00.000Z')), true);
  assert.equal(isOrderFinalizable(paymentOrder({
    status: OrderStatus.EXPIRED,
    inventoryReservationStatus: InventoryReservationStatus.RELEASED,
  }), new Date('2026-08-01T12:00:00.000Z')), false);
});

test('Reverse success requires business success and an exact server reference', () => {
  const detail = {
    RRN: 'rrn-1', RefNum: 'ref-1', TerminalNumber: 15445928,
    OrginalAmount: 1_200_000, AffectiveAmount: 1_200_000, StraceNo: 'trace-1',
  };
  assert.equal(isSuccessfulReverse({ Success: true, ResultCode: 0, ResultDescription: 'OK', TransactionDetail: detail }, 'ref-1', 15445928), true);
  assert.equal(isSuccessfulReverse({ Success: true, ResultCode: 0, ResultDescription: 'OK' }, 'ref-1', 15445928), false);
  assert.equal(isSuccessfulReverse({ Success: false, ResultCode: 0, ResultDescription: 'Rejected', TransactionDetail: detail }, 'ref-1', 15445928), false);
  assert.equal(isSuccessfulReverse({ Success: true, ResultCode: 12, ResultDescription: 'Rejected', TransactionDetail: detail }, 'ref-1', 15445928), false);
  assert.equal(isSuccessfulReverse({ Success: true, ResultCode: 0, ResultDescription: 'OK', TransactionDetail: { ...detail, RefNum: 'other' } }, 'ref-1', 15445928), false);
  assert.equal(isSuccessfulReverse({
    Success: true,
    ResultCode: 0,
    ResultDescription: 'OK',
    ReferenceNumber: 'other',
    TransactionDetail: detail,
  }, 'ref-1', 15445928), false);
  assert.equal(isSuccessfulReverse({ Success: true, ResultCode: 2, ResultDescription: 'Duplicate', TransactionDetail: detail }, 'ref-1', 15445928), false);
});

test('transient token error remains token_requesting and is not terminal failure', async () => {
  const harness = paymentStartHarness(new SepClientError('SEP_TOKEN_REQUEST_TIMEOUT', 'timeout'));
  await assert.rejects(harness.service.startSepPayment('order-1', 'user-1', { requestId: 'timeout' }));
  assert.equal(harness.calls.tokenRetry, 1);
  assert.equal(harness.calls.failed, 0);
});

test('permanent token rejection becomes failed_confirmed', async () => {
  const harness = paymentStartHarness(new SepClientError('SEP_TOKEN_INVALID_MERCHANT', 'invalid merchant'));
  await assert.rejects(harness.service.startSepPayment('order-1', 'user-1', { requestId: 'rejected' }));
  assert.equal(harness.calls.tokenRetry, 0);
  assert.equal(harness.calls.failed, 1);
});

test('a valid existing token is reused without another SEP request', async () => {
  const harness = paymentStartHarness(null, true);
  const result = await harness.service.startSepPayment('order-1', 'user-1', { requestId: 'reuse' });
  assert.equal(result.paymentTransactionId, 'attempt-1');
  assert.equal(result.redirect.fields.Token, 'token-1');
  assert.equal(harness.calls.tokenRequests, 0);
  assert.equal(harness.calls.redirected, 1);
});

test('callback endpoint service persists inbox and does not call SEP Verify synchronously', async () => {
  const harness = paymentStartHarness(null);
  const result = await harness.service.handleSepCallback({
    method: 'POST', query: {}, body: { Token: 'token-1', Status: '2', RefNum: 'ref-1' },
  });
  assert.equal(result.state, 'pending');
  assert.equal(harness.calls.inbox, 1);
  assert.equal(harness.calls.verify, 0);
});

test('payment migration backfills one intent and canonicalizes legacy attempts', async () => {
  const database = new PGlite();
  const runner = runnerFor(database);
  try {
    const orchestratorIndex = releaseMigrations.findIndex(
      (Migration) => Migration === PaymentOrchestrator1722200000017,
    );
    for (const Migration of releaseMigrations.slice(0, orchestratorIndex)) {
      await new Migration().up(runner);
    }
    await database.exec(`
      INSERT INTO users(id,email,full_name,password_hash)
        VALUES('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','task25@test','Task 25','x');
      INSERT INTO orders(id,order_number,gateway_order_id,user_id,status,payment_status,payment_method,payment_provider,
        subtotal_toman,shipping_toman,discount_toman,total_toman,amount_rial,recipient_name,
        recipient_first_name,recipient_last_name,phone,province,city,address,postal_code,unit,
        shipping_method,inventory_reservation_status,reservation_expires_at,checkout_request_hash)
      VALUES('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','ARV-T25','gateway-t25',
        'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','pending_payment','pending','online','sep',
        100,0,0,100,1000,'Task User','Task','User','09120000000','Tehran','Tehran','Address',
        '1234567890','','post','reserved',now()+interval '20 minutes',repeat('a',64));
      INSERT INTO payment_transactions(id,order_id,attempt_number,provider,status,amount_rial)
        VALUES('cccccccc-cccc-4ccc-8ccc-cccccccccccc','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',1,'sep','initiated',1000);
    `);
    await new PaymentOrchestrator1722200000017().up(runner);
    await new PaymentOrchestratorHardening1722200000018().up(runner);
    await new CommerceCoreClosure1722200000019().up(runner);
    await database.exec(`
      UPDATE payment_transactions
      SET token_attempt_count=2, verify_attempt_count=3, reverse_attempt_count=4
      WHERE id='cccccccc-cccc-4ccc-8ccc-cccccccccccc';
    `);
    await new PaymentOrchestratorClosure1722200000020().up(runner);
    const result = await database.query<{
      intent_count: number;
      attempt_status: string;
      intent_id: string;
    }>(`
      SELECT (SELECT count(*)::integer FROM payment_intents WHERE order_id='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb') intent_count,
             p.status::text attempt_status, p.intent_id::text intent_id
      FROM payment_transactions p WHERE p.id='cccccccc-cccc-4ccc-8ccc-cccccccccccc'
    `);
    assert.equal(result.rows[0].intent_count, 1);
    assert.equal(result.rows[0].attempt_status, 'created');
    assert.ok(result.rows[0].intent_id);
    const operationColumns = await database.query<{
      count: number;
      token_operation_key: string;
      verify_operation_key: string;
      reverse_operation_key: string;
    }>(`
      SELECT
        (SELECT count(*)::integer FROM information_schema.columns
         WHERE table_name='payment_transactions'
           AND column_name IN ('token_operation_key','verify_operation_key','reverse_operation_key')) count,
        token_operation_key, verify_operation_key, reverse_operation_key
      FROM payment_transactions
      WHERE id='cccccccc-cccc-4ccc-8ccc-cccccccccccc'
    `);
    assert.equal(operationColumns.rows[0].count, 3);
    assert.equal(operationColumns.rows[0].token_operation_key,
      'sep:token:cccccccc-cccc-4ccc-8ccc-cccccccccccc:2');
    assert.equal(operationColumns.rows[0].verify_operation_key,
      'sep:verify:cccccccc-cccc-4ccc-8ccc-cccccccccccc:3');
    assert.equal(operationColumns.rows[0].reverse_operation_key,
      'sep:reverse:cccccccc-cccc-4ccc-8ccc-cccccccccccc:4');
    await database.exec(`
      INSERT INTO outbox_events(dedupe_key,event_type,aggregate_type,aggregate_id,payload)
        VALUES('payment.succeeded:test','payment.succeeded','payment','test','{}');
      INSERT INTO outbox_events(dedupe_key,event_type,aggregate_type,aggregate_id,payload)
        VALUES('payment.succeeded:test','payment.succeeded','payment','test','{}')
        ON CONFLICT (dedupe_key) DO NOTHING;
    `);
    assert.equal((await database.query<{ count: number }>('SELECT count(*)::integer count FROM outbox_events')).rows[0].count, 1);
    await new PaymentOrchestratorClosure1722200000020().down(runner);
    await new CommerceCoreClosure1722200000019().down(runner);
    await new PaymentOrchestratorHardening1722200000018().down(runner);
    await new PaymentOrchestrator1722200000017().down(runner);
    const rollback = await database.query<{ payment_intents: string | null; intent_column: number }>(`
      SELECT to_regclass('payment_intents')::text payment_intents,
        (SELECT count(*)::integer FROM information_schema.columns
         WHERE table_name='payment_transactions' AND column_name='intent_id') intent_column
    `);
    assert.equal(rollback.rows[0].payment_intents, null);
    assert.equal(rollback.rows[0].intent_column, 0);
  } finally {
    await database.close();
  }
});

test('OpenAPI publishes async callbacks and every financial-review admin endpoint', async () => {
  const contract = JSON.parse(await readFile(resolve(process.cwd(), 'openapi.json'), 'utf8')) as { paths: Record<string, unknown> };
  for (const path of [
    '/api/payments/sep/callback',
    '/api/payments/orders/{orderId}/resume',
    '/api/admin/financial-reviews',
    '/api/admin/payments/{id}/reconcile',
    '/api/admin/payments/{id}/reverse',
    '/api/admin/financial-reviews/{id}/resolve',
  ]) assert.ok(contract.paths[path], path);
});

test('worker claims and integrity jobs use FOR UPDATE SKIP LOCKED and legacy repair is inspection-only', async () => {
  const [callbackInbox, reconciliation, integrityJob, inventory] = await Promise.all([
    readFile(resolve(process.cwd(), 'src/payments/payment-callback-inbox.service.ts'), 'utf8'),
    readFile(resolve(process.cwd(), 'src/payments/payment-reconciliation.processor.ts'), 'utf8'),
    readFile(resolve(process.cwd(), 'src/admin/inventory-integrity-job.service.ts'), 'utf8'),
    readFile(resolve(process.cwd(), 'src/orders/inventory-reservation.service.ts'), 'utf8'),
  ]);
  assert.match(callbackInbox, /setOnLocked\('skip_locked'\)/);
  assert.match(reconciliation, /setOnLocked\('skip_locked'\)/);
  assert.match(integrityJob, /FOR UPDATE SKIP LOCKED/);
  assert.match(inventory, /async reconcileReservedStock\(\)/);
  assert.doesNotMatch(inventory, /reconcileReservedStock\(\s*repair/);
});

function paymentOrder(overrides: Partial<Order> = {}): Order {
  return {
    id: 'order-1', orderNumber: 'ARV-T25-1', userId: 'user-1',
    status: OrderStatus.PENDING_PAYMENT, paymentStatus: OrderPaymentStatus.PENDING,
    amountRial: '1200000', phone: '09121234567', checkoutRequestHash: 'a'.repeat(64),
    inventoryReservationStatus: InventoryReservationStatus.RESERVED,
    reservationExpiresAt: new Date('2026-08-01T13:00:00.000Z'),
    ...overrides,
  } as Order;
}

function paymentAttempt(order: Order): PaymentTransaction {
  return {
    id: 'attempt-1', intentId: 'intent-1', orderId: order.id, order,
    attemptNumber: 1, provider: 'sep', status: PaymentAttemptStatus.VERIFYING,
    amountRial: order.amountRial, terminalId: '15445928',
    merchantOrderNumber: order.orderNumber, gatewayToken: 'token-1',
  } as PaymentTransaction;
}

function callback(overrides: Record<string, string> = {}) {
  return {
    token: 'token-1', state: 'OK', status: '2', terminalId: '15445928',
    amountRial: '1200000', orderNumber: 'ARV-T25-1', referenceNumber: 'ref-1',
    rrn: 'rrn-1', traceNumber: 'trace-1', ...overrides,
  };
}

function verify(): SepVerifyResponse {
  return {
    Success: true, ResultCode: 0, ResultDescription: 'Success',
    TransactionDetail: {
      RRN: 'rrn-1', RefNum: 'ref-1', TerminalNumber: 15445928,
      OrginalAmount: 1_200_000, AffectiveAmount: 1_200_000, StraceNo: 'trace-1',
    },
  };
}

function paymentStartHarness(error: SepClientError | null, reused = false) {
  const order = paymentOrder({ reservationExpiresAt: new Date(Date.now() + 20 * 60_000) });
  const transaction = {
    ...paymentAttempt(order),
    status: reused ? PaymentAttemptStatus.TOKEN_READY : PaymentAttemptStatus.TOKEN_REQUESTING,
    gatewayToken: reused ? 'token-1' : null,
    redirectUrl: reused ? 'https://sep.shaparak.ir/OnlinePG/OnlinePG' : null,
  } as PaymentTransaction;
  const calls = { tokenRetry: 0, failed: 0, tokenRequests: 0, redirected: 0, inbox: 0, verify: 0 };
  const attempts = {
    createAttempt: async () => ({ transaction, order, intent: {}, reused }),
    saveGatewayRequest: async () => undefined,
    markTokenReceived: async () => transaction,
    markRedirected: async () => { calls.redirected += 1; return transaction; },
    markTokenRetry: async () => { calls.tokenRetry += 1; },
    markFailed: async () => { calls.failed += 1; },
  } as unknown as PaymentAttemptService;
  const sep = {
    requestToken: async () => {
      calls.tokenRequests += 1;
      if (error) throw error;
      return { token: 'token-2', paymentUrl: 'https://sep.shaparak.ir/OnlinePG/OnlinePG', response: { status: 1, token: 'token-2' } };
    },
    verifyTransaction: async () => { calls.verify += 1; return verify(); },
  } as unknown as SepClient;
  const config: SepConfig = {
    enabled: true, environment: 'sandbox', terminalId: '15445928', terminalNumber: 15445928,
    tokenUrl: 'https://sep.test/token', paymentUrl: 'https://sep.shaparak.ir/OnlinePG/OnlinePG',
    receiptUrl: 'https://sep.test/receipt',
    verifyUrl: 'https://sep.test/verify', reverseUrl: 'https://sep.test/reverse',
    callbackUrl: 'https://api.test/api/payments/sep/callback', frontendUrl: 'https://store.test',
    timeoutMs: 1_000, allowedPaymentHosts: new Set(['sep.shaparak.ir']),
  };
  const inbox = {
    ingest: async () => { calls.inbox += 1; return { inbox: {}, duplicate: false, orderNumber: order.orderNumber }; },
  };
  const reconciliation = { kick: () => undefined };
  return {
    service: new PaymentsService(config, sep, attempts, inbox as never, reconciliation as never),
    calls,
  };
}

test('Outbox publisher fails closed at Production startup without a destination', () => {
  const previous = {
    endpoint: process.env.OUTBOX_WEBHOOK_URL,
    allowLogOnly: process.env.OUTBOX_ALLOW_LOG_ONLY,
    nodeEnv: process.env.NODE_ENV,
  };
  try {
    delete process.env.OUTBOX_WEBHOOK_URL;
    process.env.OUTBOX_ALLOW_LOG_ONLY = 'false';
    process.env.NODE_ENV = 'production';
    assert.throws(
      () => new OutboxPublisher().onApplicationBootstrap(),
      /OUTBOX_WEBHOOK_URL is required/,
    );
  } finally {
    if (previous.endpoint === undefined) delete process.env.OUTBOX_WEBHOOK_URL;
    else process.env.OUTBOX_WEBHOOK_URL = previous.endpoint;
    if (previous.allowLogOnly === undefined) delete process.env.OUTBOX_ALLOW_LOG_ONLY;
    else process.env.OUTBOX_ALLOW_LOG_ONLY = previous.allowLogOnly;
    if (previous.nodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous.nodeEnv;
  }
});

test('Outbox publisher sends an idempotent signed event before marking delivery complete', async () => {
  const requests: Array<{ headers: Record<string, string | string[] | undefined>; body: string }> = [];
  const server = createServer((request, response) => {
    let body = '';
    request.setEncoding('utf8');
    request.on('data', (chunk) => { body += chunk; });
    request.on('end', () => {
      requests.push({ headers: request.headers, body });
      response.writeHead(204).end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const previous = {
    endpoint: process.env.OUTBOX_WEBHOOK_URL,
    secret: process.env.OUTBOX_WEBHOOK_SECRET,
    nodeEnv: process.env.NODE_ENV,
  };
  try {
    const port = (server.address() as AddressInfo).port;
    process.env.OUTBOX_WEBHOOK_URL = `http://127.0.0.1:${port}/events`;
    process.env.OUTBOX_WEBHOOK_SECRET = 'task25-test-secret';
    process.env.NODE_ENV = 'test';
    const event = {
      id: 'event-1', dedupeKey: 'order.paid:order-1', eventType: 'order.paid',
      aggregateType: 'order', aggregateId: 'order-1', payload: { orderId: 'order-1' },
      createdAt: new Date('2026-08-01T12:00:00.000Z'),
    } as OutboxEvent;
    await new OutboxPublisher().publish(event);
    assert.equal(requests.length, 1);
    assert.equal(requests[0].headers['idempotency-key'], event.dedupeKey);
    assert.match(String(requests[0].headers['x-redstone-signature']), /^sha256=[a-f0-9]{64}$/);
    assert.equal(JSON.parse(requests[0].body).eventId, event.id);
  } finally {
    if (previous.endpoint === undefined) delete process.env.OUTBOX_WEBHOOK_URL;
    else process.env.OUTBOX_WEBHOOK_URL = previous.endpoint;
    if (previous.secret === undefined) delete process.env.OUTBOX_WEBHOOK_SECRET;
    else process.env.OUTBOX_WEBHOOK_SECRET = previous.secret;
    if (previous.nodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous.nodeEnv;
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test('Payment Intent aggregate is not downgraded by one terminal Attempt', () => {
  assert.deepEqual(
    aggregatePaymentState([
      { status: PaymentAttemptStatus.FAILED_CONFIRMED, gatewayToken: null, referenceNumber: null, callbackReceivedAt: null, lastErrorCode: 'SEP_TOKEN_REJECTED' },
      { status: PaymentAttemptStatus.VERIFY_RETRY_PENDING, gatewayToken: 'token-2', referenceNumber: 'ref-2', callbackReceivedAt: new Date(), lastErrorCode: 'SEP_VERIFY_TIMEOUT' },
    ]),
    { intentStatus: PaymentIntentStatus.PROCESSING, orderPaymentStatus: OrderPaymentStatus.PENDING },
  );
  assert.deepEqual(
    aggregatePaymentState([
      { status: PaymentAttemptStatus.REVERSED, gatewayToken: 'token-1', referenceNumber: 'ref-1', callbackReceivedAt: new Date(), lastErrorCode: null },
      { status: PaymentAttemptStatus.MANUAL_REVIEW, gatewayToken: 'token-2', referenceNumber: 'ref-2', callbackReceivedAt: new Date(), lastErrorCode: 'REVERSE_RETRY_EXHAUSTED' },
    ]),
    { intentStatus: PaymentIntentStatus.FINANCIAL_REVIEW, orderPaymentStatus: OrderPaymentStatus.FINANCIAL_REVIEW },
  );
  assert.deepEqual(
    aggregatePaymentState([
      { status: PaymentAttemptStatus.CANCELED_CONFIRMED, gatewayToken: 'token-1', referenceNumber: null, callbackReceivedAt: new Date(), lastErrorCode: 'SEP_CANCELED_CONFIRMED' },
    ]),
    { intentStatus: PaymentIntentStatus.CANCELED, orderPaymentStatus: OrderPaymentStatus.CANCELED },
  );
});

test('manual review and succeeded drift retain reservation until financial resolution', () => {
  assert.equal(isBankResolutionPending({ status: PaymentAttemptStatus.MANUAL_REVIEW }), true);
  assert.equal(isBankResolutionPending({ status: PaymentAttemptStatus.SUCCEEDED }), true);
  assert.equal(isBankResolutionPending({ status: PaymentAttemptStatus.FAILED_CONFIRMED }), false);
});

test('token recovery has a finite production retry budget', () => {
  assert.equal(MAX_TOKEN_ATTEMPTS, 5);
});

test('Payment Intent is authoritative for the customer payment status', () => {
  assert.equal(
    paymentStatusFromIntent(
      { status: PaymentIntentStatus.SUCCEEDED, lastErrorCode: null },
      OrderPaymentStatus.FAILED,
    ),
    OrderPaymentStatus.PAID,
  );
  assert.equal(
    paymentStatusFromIntent(
      { status: PaymentIntentStatus.REVERSED, lastErrorCode: null },
      OrderPaymentStatus.PAID,
    ),
    OrderPaymentStatus.REVERSED,
  );
  assert.equal(
    paymentStatusFromIntent(
      { status: PaymentIntentStatus.REQUIRES_PAYMENT, lastErrorCode: 'SEP_REJECTED' },
      OrderPaymentStatus.PENDING,
    ),
    OrderPaymentStatus.FAILED,
  );
  assert.equal(
    paymentStatusFromIntent(
      { status: PaymentIntentStatus.REFUNDED, lastErrorCode: null },
      OrderPaymentStatus.REFUND_PENDING,
    ),
    OrderPaymentStatus.REFUNDED,
  );
});

test('Task 25 hardening guards all active attempts and recovers expired Verify leases', async () => {
  const attemptSource = await readFile(
    resolve(process.cwd(), 'src/payments/payment-attempt.service.ts'),
    'utf8',
  );
  const workerSource = await readFile(
    resolve(process.cwd(), 'src/payments/payment-reconciliation.processor.ts'),
    'utf8',
  );
  assert.match(attemptSource, /let allAttempts = await repository/);
  assert.match(attemptSource, /tokenResolutionDeadline/);
  assert.match(attemptSource, /beginTokenRetry/);
  assert.match(attemptSource, /markTokenWindowExpiredForResolution/);
  assert.match(workerSource, /row\.status = PaymentAttemptStatus\.VERIFY_RETRY_PENDING/);
  assert.match(workerSource, /expireAfterConfirmedNoCharge/);
  assert.match(workerSource, /PaymentAttemptStatus\.TOKEN_READY/);
  assert.match(workerSource, /PaymentAttemptStatus\.REDIRECTED/);
  assert.match(workerSource, /reconcileAttempt\(id, false, true\)/);

  const intentSource = await readFile(
    resolve(process.cwd(), 'src/payments/payment-intent.service.ts'),
    'utf8',
  );
  assert.match(intentSource, /\.orIgnore\(\)/);

  const reverseSource = await readFile(
    resolve(process.cwd(), 'src/payments/payment-reverse.service.ts'),
    'utf8',
  );
  assert.match(reverseSource, /claimOwned = false/);
  assert.match(reverseSource, /!claimOwned && attempt\.nextRetryAt/);
  assert.match(reverseSource, /settleAfterSuccessfulReverse/);

  const lifecycleSource = await readFile(
    resolve(process.cwd(), 'src/orders/order-lifecycle.service.ts'),
    'utf8',
  );
  assert.match(lifecycleSource, /async settleAfterSuccessfulReverse/);
  assert.match(lifecycleSource, /OrderPaymentStatus\.REVERSED/);
  assert.doesNotMatch(workerSource, /RECEIPT_PERMANENT_FAILURE/);
  assert.match(workerSource, /RECEIPT_RETRY_EXHAUSTED/);
});

test('a fully reversed aggregate remains reversed after later no-charge outcomes', () => {
  assert.deepEqual(
    aggregatePaymentState([
      { status: PaymentAttemptStatus.REVERSED, gatewayToken: 'token-1', referenceNumber: 'ref-1', callbackReceivedAt: new Date(), lastErrorCode: null },
      { status: PaymentAttemptStatus.FAILED_CONFIRMED, gatewayToken: null, referenceNumber: null, callbackReceivedAt: null, lastErrorCode: 'SEP_FAILED_CONFIRMED' },
    ]),
    { intentStatus: PaymentIntentStatus.REVERSED, orderPaymentStatus: OrderPaymentStatus.REVERSED },
  );
  assert.equal(hasBankEvidence({
    status: PaymentAttemptStatus.REVERSED,
    gatewayToken: 'token-1',
    referenceNumber: 'ref-1',
  }), false);
});

test('internal SEP operation keys are stable and sequence-bound', () => {
  assert.equal(
    sepPaymentOperationKey('00000000-0000-4000-8000-000000000001', 'verify', 3),
    'sep:verify:00000000-0000-4000-8000-000000000001:3',
  );
  assert.throws(() => sepPaymentOperationKey('', 'token', 1));
  assert.throws(() => sepPaymentOperationKey('attempt', 'reverse', 0));
});
