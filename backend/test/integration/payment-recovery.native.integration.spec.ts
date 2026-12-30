import { fork } from 'node:child_process';
import { resolve } from 'node:path';
import { DataSource } from 'typeorm';
import { PaymentAttemptStatus } from '../../src/common/enums/payment-attempt-status.enum';
import { PaymentCallbackInboxStatus } from '../../src/common/enums/payment-callback-inbox-status.enum';
import type { OrderLifecycleService } from '../../src/orders/order-lifecycle.service';
import type { FinancialReviewService } from '../../src/payments/financial-review.service';
import type { PaymentAttemptService } from '../../src/payments/payment-attempt.service';
import { PaymentCallbackInboxService } from '../../src/payments/payment-callback-inbox.service';
import type { PaymentFinalizationService } from '../../src/payments/payment-finalization.service';
import { PaymentReconciliationProcessor } from '../../src/payments/payment-reconciliation.processor';
import type { PaymentReverseService } from '../../src/payments/payment-reverse.service';
import type { SepClient } from '../../src/payments/providers/sep/sep.client';
import type { SepConfig } from '../../src/payments/providers/sep/sep.config';
import { seedOrder, seedPaymentAttempt, seedUser } from '../fixtures/core.fixture';
import { createIntegrationDataSource, resetIntegrationDatabase } from '../helpers/database';

const describeNative = process.env.NATIVE_POSTGRES_17 === 'true' ? describe : describe.skip;

describeNative('Task 25 PostgreSQL 17 multi-instance recovery', () => {
  let first: DataSource;
  let second: DataSource;

  beforeAll(async () => {
    process.env.PAYMENT_RECONCILIATION_AUTOKICK_ENABLED = 'false';
    first = createIntegrationDataSource();
    await first.initialize();
    await first.runMigrations();
    second = createIntegrationDataSource();
    await second.initialize();
  });

  beforeEach(async () => resetIntegrationDatabase(first));

  afterAll(async () => {
    await first?.destroy();
    await second?.destroy();
  });

  test('two backend instances claim callback inbox rows without overlap', async () => {
    await first.query(`
      INSERT INTO payment_callback_inbox
        (provider,event_fingerprint,gateway_token,payload,received_at,status,attempt_count,next_attempt_at)
      SELECT 'sep', encode(sha256(('callback-' || value)::bytea),'hex'), 'token-' || value,
             '{}'::jsonb, now(), 'pending', 0, now()
      FROM generate_series(1,4) value
    `);
    const left = new PaymentCallbackInboxService(first);
    const right = new PaymentCallbackInboxService(second);
    const [leftIds, rightIds] = await Promise.all([
      left.claimDueIds(2),
      right.claimDueIds(2),
    ]);
    expect(leftIds).toHaveLength(2);
    expect(rightIds).toHaveLength(2);
    expect(new Set([...leftIds, ...rightIds]).size).toBe(4);
  });

  test('callback remains durable across an instance loss and abandoned claims are reclaimed', async () => {
    const inbox = new PaymentCallbackInboxService(first);
    const persisted = await inbox.ingest({
      method: 'POST', query: {}, body: { Token: 'durable-token', RefNum: 'durable-ref' },
    });
    expect((await second.query(
      `SELECT status FROM payment_callback_inbox WHERE id=$1`,
      [persisted.inbox.id],
    ) as Array<{ status: string }>)[0].status).toBe(PaymentCallbackInboxStatus.PENDING);

    await first.query(`
      UPDATE payment_callback_inbox SET status='processing', updated_at=now()-interval '6 minutes'
      WHERE id=$1
    `, [persisted.inbox.id]);
    await inbox.recoverAbandoned();
    expect((await second.query(
      `SELECT status FROM payment_callback_inbox WHERE id=$1`,
      [persisted.inbox.id],
    ) as Array<{ status: string }>)[0].status).toBe(PaymentCallbackInboxStatus.RETRY);
  });

  test('SIGKILL during Verify is recovered to a retryable lease', async () => {
    if (process.platform === 'win32') return;
    const user = await seedUser(first);
    const order = await seedOrder(first, user);
    const attempt = await seedPaymentAttempt(first, order, {
      status: PaymentAttemptStatus.VERIFY_PENDING,
      gatewayToken: 'verify-token',
      referenceNumber: 'verify-ref',
    });
    await runCrashWorker('verify-lease', attempt.id);
    await first.query(
      `UPDATE payment_transactions SET next_retry_at=now()-interval '1 second' WHERE id=$1`,
      [attempt.id],
    );
    const processor = reconciliationProcessor(first);
    await processor.onApplicationBootstrap();
    const recovered = await first.query(
      `SELECT status,next_retry_at FROM payment_transactions WHERE id=$1`,
      [attempt.id],
    ) as Array<{ status: string; next_retry_at: Date | null }>;
    expect(recovered[0].status).toBe(PaymentAttemptStatus.VERIFY_RETRY_PENDING);
    expect(recovered[0].next_retry_at).not.toBeNull();
  });

  test('SIGKILL after callback persistence keeps the inbox event durable', async () => {
    if (process.platform === 'win32') return;
    const result = await runCrashWorker('callback-persist', 'crash-callback-token');
    const rows = await second.query(
      `SELECT status,gateway_token FROM payment_callback_inbox WHERE id=$1`,
      [result.id],
    ) as Array<{ status: string; gateway_token: string }>;
    expect(rows[0]).toEqual({
      status: PaymentCallbackInboxStatus.PENDING,
      gateway_token: 'crash-callback-token',
    });
  });

  test('SIGKILL during Reverse leaves a lease that becomes claimable after expiry', async () => {
    if (process.platform === 'win32') return;
    const user = await seedUser(first);
    const order = await seedOrder(first, user);
    const attempt = await seedPaymentAttempt(first, order, {
      status: PaymentAttemptStatus.REVERSE_PENDING,
      referenceNumber: 'reverse-ref',
    });
    await runCrashWorker('reverse-lease', attempt.id);
    await first.query(
      `UPDATE payment_transactions SET next_retry_at=now()-interval '1 second' WHERE id=$1`,
      [attempt.id],
    );
    const claimed = await first.transaction(async (manager) => manager.query(`
      SELECT id FROM payment_transactions
      WHERE id=$1 AND status IN ('reverse_pending','reverse_retry_pending')
        AND next_retry_at <= now()
      FOR UPDATE SKIP LOCKED
    `, [attempt.id])) as Array<{ id: string }>;
    expect(claimed).toEqual([{ id: attempt.id }]);
  });

  test('SIGKILL during an open financial transaction leaves no partial finalization state', async () => {
    if (process.platform === 'win32') return;
    const user = await seedUser(first);
    const order = await seedOrder(first, user);
    const attempt = await seedPaymentAttempt(first, order, {
      status: PaymentAttemptStatus.VERIFYING,
    });
    await runCrashWorker('finalization-open', order.id, attempt.id);

    const states = await first.query(`
      SELECT o.status order_status,p.status payment_status
      FROM orders o JOIN payment_transactions p ON p.order_id=o.id
      WHERE o.id=$1
    `, [order.id]) as Array<{ order_status: string; payment_status: string }>;
    expect(states[0]).toEqual({
      order_status: 'pending_payment',
      payment_status: PaymentAttemptStatus.VERIFYING,
    });
  });

  function reconciliationProcessor(dataSource: DataSource): PaymentReconciliationProcessor {
    return new PaymentReconciliationProcessor(
      dataSource,
      {} as SepConfig,
      new PaymentCallbackInboxService(dataSource),
      {} as PaymentAttemptService,
      {} as SepClient,
      {} as PaymentFinalizationService,
      {} as PaymentReverseService,
      {} as FinancialReviewService,
      {} as OrderLifecycleService,
    );
  }

  async function runCrashWorker(
    mode: 'callback-persist' | 'verify-lease' | 'reverse-lease' | 'finalization-open',
    firstId?: string,
    secondId?: string,
  ): Promise<Record<string, string>> {
    const worker = fork(
      resolve(process.cwd(), 'test/fixtures/postgres-payment-crash-worker.cjs'),
      [mode, firstId ?? '', secondId ?? ''],
      { stdio: ['ignore', 'ignore', 'ignore', 'ipc'], env: process.env },
    );
    const result = await new Promise<Record<string, string>>((resolveReady, reject) => {
      const timeout = setTimeout(() => reject(new Error(`Crash worker ${mode} did not reach its kill point.`)), 10_000);
      worker.once('error', reject);
      worker.on('message', (message: unknown) => {
        const payload = message as Record<string, string>;
        if (payload.state === 'error') {
          clearTimeout(timeout);
          reject(new Error(payload.message ?? `Crash worker ${mode} failed.`));
          return;
        }
        clearTimeout(timeout);
        resolveReady(payload);
      });
    });
    const exited = new Promise<void>((resolveExit) => worker.once('exit', () => resolveExit()));
    worker.kill('SIGKILL');
    await exited;
    return result;
  }

});
