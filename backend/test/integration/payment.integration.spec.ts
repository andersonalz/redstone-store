import type { INestApplication } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { InventoryReservationStatus } from '../../src/common/enums/inventory-reservation-status.enum';
import { OrderStatus } from '../../src/common/enums/order-status.enum';
import { PaymentAttemptStatus } from '../../src/common/enums/payment-attempt-status.enum';
import { OrderPaymentStatus } from '../../src/common/enums/payment-status.enum';
import {
  Order,
  FinancialReview,
  OutboxEvent,
  PaymentCallbackEvent,
  PaymentCallbackInbox,
  PaymentTransaction,
  Product,
} from '../../src/entities/entities';
import { OrderLifecycleService } from '../../src/orders/order-lifecycle.service';
import { OrdersService } from '../../src/orders/orders.service';
import {
  RawSepCallbackPayload,
  PaymentsService,
} from '../../src/payments/payments.service';
import { PaymentReconciliationProcessor } from '../../src/payments/payment-reconciliation.processor';
import { PaymentAttemptService } from '../../src/payments/payment-attempt.service';
import {
  quotedCheckoutInput,
  exceptionCode,
  seedProduct,
  seedUser,
  User,
} from '../fixtures/core.fixture';
import { SepFixtureServer } from '../fixtures/sep.fixture';
import { createIntegrationApplication } from '../helpers/application';
import { resetIntegrationDatabase } from '../helpers/database';

describe('P0 SEP Payment with PostgreSQL transactions', () => {
  const sep = new SepFixtureServer();
  let app: INestApplication;
  let dataSource: DataSource;
  let orders: OrdersService;
  let payments: PaymentsService;
  let lifecycle: OrderLifecycleService;
  let reconciliation: PaymentReconciliationProcessor;
  let attemptService: PaymentAttemptService;

  beforeAll(async () => {
    await sep.start();
    app = await createIntegrationApplication();
    dataSource = app.get(DataSource);
    orders = app.get(OrdersService);
    payments = app.get(PaymentsService);
    lifecycle = app.get(OrderLifecycleService);
    reconciliation = app.get(PaymentReconciliationProcessor);
    attemptService = app.get(PaymentAttemptService);
  });

  beforeEach(async () => {
    sep.reset();
    await resetIntegrationDatabase(dataSource);
  });

  afterAll(async () => {
    await app.close();
    await sep.stop();
  });

  test('Start SEP persists attempt 1 and the gateway token', async () => {
    const context = await createCheckout();

    const started = await start(context);

    expect(started.attemptNumber).toBe(1);
    expect(started.redirect.fields.Token).toBe('integration-token-1');
    const transaction = await dataSource
      .getRepository(PaymentTransaction)
      .findOneByOrFail({ id: started.paymentTransactionId });
    expect(transaction.status).toBe(PaymentAttemptStatus.REDIRECTED);
    expect(transaction.gatewayToken).toBe('integration-token-1');
  });

  test('Start persists a deterministic internal Token operation identity', async () => {
    const context = await createCheckout();
    const started = await start(context);
    const transaction = await dataSource.getRepository(PaymentTransaction).findOneByOrFail({
      id: started.paymentTransactionId,
    });

    expect(transaction.tokenAttemptCount).toBe(1);
    expect(transaction.tokenOperationKey).toBe(
      `sep:token:${transaction.id}:1`,
    );
  });

  test('Resume returns the existing Redirect without a new SEP Token request', async () => {
    const context = await createCheckout();
    const started = await start(context);
    const tokenCallsBeforeResume = sep.tokenCount;

    const resumed = await payments.resumeSepPayment(
      context.order.id,
      context.user.id,
    );

    expect(resumed).toEqual({ ...started, state: 'resumed' });
    expect(sep.tokenCount).toBe(tokenCallsBeforeResume);
    expect(await attemptsFor(context.order.id)).toHaveLength(1);
  });

  test('Resume never redirects a canceled or expired Order even when its Token is still valid', async () => {
    const context = await createCheckout();
    await start(context);
    await dataSource.getRepository(Order).update(context.order.id, {
      status: OrderStatus.CANCELED,
      paymentStatus: OrderPaymentStatus.CANCELED,
    });

    await expect(
      payments.resumeSepPayment(context.order.id, context.user.id),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'ORDER_NOT_PAYABLE' }),
    });
    expect(sep.tokenCount).toBe(1);
  });

  test('a concurrent recovered Token and retry response are persisted as separate Attempts', async () => {
    const context = await createCheckout();
    const started = await start(context);
    const original = await dataSource.getRepository(PaymentTransaction).findOneByOrFail({
      id: started.paymentTransactionId,
    });

    const split = await attemptService.markTokenReceived(
      original.id,
      'integration-token-race-2',
      { status: 1, token: 'integration-token-race-2' },
      new Date(),
      started.redirect.url,
      new Date(Date.now() + 10 * 60_000),
    );

    const persisted = await attemptsFor(context.order.id);
    expect(persisted).toHaveLength(2);
    expect(persisted.map((attempt) => attempt.gatewayToken)).toEqual([
      started.redirect.fields.Token,
      'integration-token-race-2',
    ]);
    expect(new Set(persisted.map((attempt) => attempt.tokenOperationKey)).size).toBe(2);
    expect(split.tokenOperationKey).toBe(`sep:token:${split.id}:1`);
    expect(split.attemptNumber).toBe(2);
    expect(split.id).not.toBe(original.id);
  });

  test('a late duplicate Token response never downgrades Verify state', async () => {
    const context = await createCheckout();
    const started = await start(context);
    await dataSource.getRepository(PaymentTransaction).update(started.paymentTransactionId, {
      status: PaymentAttemptStatus.VERIFY_RETRY_PENDING,
      nextRetryAt: new Date(Date.now() + 60_000),
    });

    await attemptService.markTokenReceived(
      started.paymentTransactionId,
      started.redirect.fields.Token,
      { status: 1, token: started.redirect.fields.Token },
      new Date(),
      started.redirect.url,
      new Date(Date.now() + 10 * 60_000),
    );

    const persisted = await dataSource.getRepository(PaymentTransaction).findOneByOrFail({
      id: started.paymentTransactionId,
    });
    expect(persisted.status).toBe(PaymentAttemptStatus.VERIFY_RETRY_PENDING);
  });

  test('Token Failure finalizes the attempt as failed without releasing inventory', async () => {
    const context = await createCheckout();
    sep.tokenFailure = true;

    let error: unknown;
    try {
      await start(context);
    } catch (caught) {
      error = caught;
    }

    expect(exceptionCode(error)).toBe('SEP_TOKEN_REQUEST_FAILED');
    const transaction = await dataSource
      .getRepository(PaymentTransaction)
      .findOneByOrFail({ orderId: context.order.id });
    expect(transaction.status).toBe(PaymentAttemptStatus.FAILED);
    expect(transaction.errorCode).toBe('SEP_TOKEN_TOKEN_DENIED');
    expect(
      (await reloadProduct(context.product.id)).reservedStock,
    ).toBe(1);
  });

  test('Token retry exhaustion closes the no-charge Attempt and releases reservations', async () => {
    const context = await createCheckout();
    sep.tokenDropResponse = true;
    await expect(start(context)).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'SEP_TOKEN_STATUS_UNKNOWN' }),
    });

    const transaction = await transactionFor(context.order.id);
    await dataSource.getRepository(PaymentTransaction).update(transaction.id, {
      tokenAttemptCount: 5,
      tokenResolutionDeadline: new Date(Date.now() - 1_000),
      nextRetryAt: new Date(Date.now() - 1_000),
    });

    await reconciliation.runOnce();

    const exhausted = await transactionFor(context.order.id);
    const order = await reloadOrder(context.order.id);
    const product = await reloadProduct(context.product.id);
    expect(exhausted.status).toBe(PaymentAttemptStatus.EXPIRED);
    expect(exhausted.lastErrorCode).toBe(
      'SEP_TOKEN_RETRY_EXHAUSTED_NO_BANK_IDENTITY',
    );
    expect(order.status).toBe(OrderStatus.EXPIRED);
    expect(product).toMatchObject({ stock: 5, reservedStock: 0 });
  });

  test('Callback Success verifies, commits inventory and marks the order paid', async () => {
    const context = await createCheckout(2);
    const started = await start(context);

    const outcome = await payments.handleSepCallback(
      callback(context.order, started.redirect.fields.Token, 'success-1'),
    );

    expect(outcome.state).toBe('pending');
    await drainUntil(async () => (await reloadOrder(context.order.id)).status === OrderStatus.PAID);
    const order = await reloadOrder(context.order.id);
    expect(order.status).toBe(OrderStatus.PAID);
    expect(order.paymentStatus).toBe(OrderPaymentStatus.PAID);
    expect(order.inventoryReservationStatus).toBe(
      InventoryReservationStatus.COMMITTED,
    );
    const product = await reloadProduct(context.product.id);
    expect(product.stock).toBe(3);
    expect(product.reservedStock).toBe(0);
    const transaction = await transactionFor(context.order.id);
    expect(transaction.verifyAttemptCount).toBe(1);
    expect(transaction.verifyOperationKey).toBe(
      `sep:verify:${transaction.id}:1`,
    );
  });

  test('Callback Failed records a terminal failure but keeps the reservation retryable', async () => {
    const context = await createCheckout();
    const started = await start(context);

    const outcome = await payments.handleSepCallback(
      callback(
        context.order,
        started.redirect.fields.Token,
        'failed-1',
        { State: 'Failed', Status: '3', RefNum: '' },
      ),
    );

    expect(outcome.state).toBe('pending');
    await drainUntil(async () => (await transactionFor(context.order.id)).status === PaymentAttemptStatus.FAILED_CONFIRMED);
    const transaction = await transactionFor(context.order.id);
    expect(transaction.status).toBe(PaymentAttemptStatus.FAILED);
    const order = await reloadOrder(context.order.id);
    expect(order.status).toBe(OrderStatus.PENDING_PAYMENT);
    expect(order.paymentStatus).toBe(OrderPaymentStatus.FAILED);
    expect(order.inventoryReservationStatus).toBe(
      InventoryReservationStatus.RESERVED,
    );
  });

  test('browser failure cannot override a successful server receipt', async () => {
    const context = await createCheckout();
    const started = await start(context);
    sep.setReceiptFromCallback(started.redirect.fields.Token, 'browser-failed-bank-success');
    const payload: RawSepCallbackPayload = {
      method: 'POST', query: {}, body: {
        Token: started.redirect.fields.Token,
        State: 'Failed', Status: '3', TerminalId: '15445928',
        Amount: context.order.amountRial, ResNum: context.order.orderNumber,
        RefNum: '', RRN: '', TraceNo: '',
      },
    };
    await payments.handleSepCallback(payload);
    await drainUntil(async () => (await reloadOrder(context.order.id)).status === OrderStatus.PAID);
    expect((await transactionFor(context.order.id)).status).toBe(PaymentAttemptStatus.SUCCEEDED);
  });

  test('Callback Canceled records user cancellation without canceling the order', async () => {
    const context = await createCheckout();
    const started = await start(context);

    const outcome = await payments.handleSepCallback(
      callback(
        context.order,
        started.redirect.fields.Token,
        'canceled-1',
        { State: 'CanceledByUser', Status: '1', RefNum: '' },
      ),
    );

    expect(outcome.state).toBe('pending');
    await drainUntil(async () => (await transactionFor(context.order.id)).status === PaymentAttemptStatus.CANCELED_CONFIRMED);
    expect((await transactionFor(context.order.id)).status).toBe(
      PaymentAttemptStatus.CANCELED,
    );
    const order = await reloadOrder(context.order.id);
    expect(order.status).toBe(OrderStatus.PENDING_PAYMENT);
    expect(order.paymentStatus).toBe(OrderPaymentStatus.CANCELED);
  });

  test('Lost token response is recovered by an early callback before Redirect is stored', async () => {
    const context = await createCheckout();
    sep.tokenDropResponse = true;

    await expect(start(context)).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'SEP_TOKEN_STATUS_UNKNOWN' }),
    });
    const pending = await transactionFor(context.order.id);
    expect(pending.status).toBe(PaymentAttemptStatus.TOKEN_REQUESTING);
    expect(pending.gatewayToken).toBeNull();
    expect(sep.lastIssuedToken).toBeTruthy();

    sep.tokenDropResponse = false;
    await payments.handleSepCallback(
      callback(context.order, sep.lastIssuedToken!, 'lost-response-success'),
    );
    await drainUntil(async () => (await reloadOrder(context.order.id)).status === OrderStatus.PAID);
    expect((await transactionFor(context.order.id)).gatewayToken).toBe(sep.lastIssuedToken);
  });

  test('lost first token and successful retry preserve both charges for deterministic Reverse', async () => {
    const context = await createCheckout();
    sep.tokenDropResponse = true;
    await expect(start(context)).rejects.toBeDefined();
    const lostToken = sep.lastIssuedToken!;

    sep.tokenDropResponse = false;
    await forceAttemptDue(context.order.id);
    await reconciliation.runOnce();
    const recoveredRetryToken = sep.lastIssuedToken!;
    expect(recoveredRetryToken).not.toBe(lostToken);

    await payments.handleSepCallback(callback(context.order, lostToken, 'lost-token-paid'));
    await drainUntil(async () => (await reloadOrder(context.order.id)).status === OrderStatus.PAID);
    const recoveredAttempts = await attemptsFor(context.order.id);
    expect(recoveredAttempts).toHaveLength(2);
    expect(recoveredAttempts.every((attempt) => Boolean(attempt.tokenOperationKey))).toBe(true);
    expect(new Set(recoveredAttempts.map((attempt) => attempt.tokenOperationKey)).size).toBe(2);

    await payments.handleSepCallback(callback(context.order, recoveredRetryToken, 'retry-token-late-paid'));
    await drainUntil(async () => {
      const attempts = await attemptsFor(context.order.id);
      return attempts.some((attempt) => attempt.gatewayToken === recoveredRetryToken && attempt.status === PaymentAttemptStatus.REVERSED);
    });
    expect(sep.reverseCount).toBe(1);
    expect(await reloadProduct(context.product.id)).toMatchObject({ stock: 4, reservedStock: 0 });
  });

  test('Failed callback followed by server-confirmed success finalizes the same attempt', async () => {
    const context = await createCheckout();
    const started = await start(context);
    await payments.handleSepCallback(callback(context.order, started.redirect.fields.Token, 'failed-first', {
      State: 'Failed', Status: '3', RefNum: '',
    }));
    await drainUntil(async () => (await transactionFor(context.order.id)).status === PaymentAttemptStatus.FAILED_CONFIRMED);

    await payments.handleSepCallback(callback(context.order, started.redirect.fields.Token, 'failed-then-success'));
    await drainUntil(async () => (await reloadOrder(context.order.id)).status === OrderStatus.PAID);
    expect((await transactionFor(context.order.id)).status).toBe(PaymentAttemptStatus.SUCCEEDED);
  });

  test('Canceled callback followed by server-confirmed success finalizes the same attempt', async () => {
    const context = await createCheckout();
    const started = await start(context);
    await payments.handleSepCallback(callback(context.order, started.redirect.fields.Token, 'canceled-first', {
      State: 'CanceledByUser', Status: '1', RefNum: '',
    }));
    await drainUntil(async () => (await transactionFor(context.order.id)).status === PaymentAttemptStatus.CANCELED_CONFIRMED);

    await payments.handleSepCallback(callback(context.order, started.redirect.fields.Token, 'canceled-then-success'));
    await drainUntil(async () => (await reloadOrder(context.order.id)).status === OrderStatus.PAID);
    expect((await transactionFor(context.order.id)).status).toBe(PaymentAttemptStatus.SUCCEEDED);
  });

  test('a failed callback arriving after success cannot downgrade the bank result', async () => {
    const context = await createCheckout();
    const started = await start(context);
    await payments.handleSepCallback(callback(context.order, started.redirect.fields.Token, 'success-before-failure'));
    await drainUntil(async () => (await reloadOrder(context.order.id)).status === OrderStatus.PAID);

    await payments.handleSepCallback(callback(context.order, started.redirect.fields.Token, 'late-failure', {
      State: 'Failed', Status: '3', RefNum: '',
    }));
    await reconciliation.runOnce();
    expect((await reloadOrder(context.order.id)).status).toBe(OrderStatus.PAID);
    expect((await transactionFor(context.order.id)).status).toBe(PaymentAttemptStatus.SUCCEEDED);
  });

  test('Verify HTTP 500 is retried and later success finalizes payment', async () => {
    const context = await createCheckout();
    const started = await start(context);
    sep.verifyHttpFailures = 1;
    await payments.handleSepCallback(callback(context.order, started.redirect.fields.Token, 'verify-http-retry'));
    await reconciliation.runOnce();
    expect((await transactionFor(context.order.id)).status).toBe(PaymentAttemptStatus.VERIFY_RETRY_PENDING);

    await forceAttemptDue(context.order.id);
    await reconciliation.runOnce();
    expect((await reloadOrder(context.order.id)).status).toBe(OrderStatus.PAID);
    expect(sep.verifyCount).toBe(2);
  });

  test('Verify timeout is retried and later success finalizes payment', async () => {
    const context = await createCheckout();
    const started = await start(context);
    sep.verifyDelayMs = 1_100;
    await payments.handleSepCallback(callback(context.order, started.redirect.fields.Token, 'verify-timeout-retry'));
    await reconciliation.runOnce();
    expect((await transactionFor(context.order.id)).status).toBe(PaymentAttemptStatus.VERIFY_RETRY_PENDING);

    sep.verifyDelayMs = 0;
    await forceAttemptDue(context.order.id);
    await reconciliation.runOnce();
    expect((await reloadOrder(context.order.id)).status).toBe(OrderStatus.PAID);
  });

  test('terminal mismatch enters Manual Financial Review without inventory commit', async () => {
    const context = await createCheckout();
    const started = await start(context);
    await payments.handleSepCallback(callback(context.order, started.redirect.fields.Token, 'terminal-mismatch', {
      TerminalId: '99999999',
    }));
    await drainUntil(async () => (await transactionFor(context.order.id)).status === PaymentAttemptStatus.MANUAL_REVIEW);
    expect((await transactionFor(context.order.id)).errorCode).toBe('SEP_RECEIPT_TERMINAL_MISMATCH');
    expect(await reloadProduct(context.product.id)).toMatchObject({ stock: 5, reservedStock: 1 });
  });

  test('reference replay across orders enters Manual Financial Review', async () => {
    const first = await createCheckout();
    const second = await createCheckout();
    const firstStart = await start(first);
    const secondStart = await start(second);
    await payments.handleSepCallback(callback(first.order, firstStart.redirect.fields.Token, 'shared-reference'));
    await drainUntil(async () => (await reloadOrder(first.order.id)).status === OrderStatus.PAID);

    await payments.handleSepCallback(callback(second.order, secondStart.redirect.fields.Token, 'shared-reference'));
    await drainUntil(async () => (await transactionFor(second.order.id)).status === PaymentAttemptStatus.MANUAL_REVIEW);
    expect(await dataSource.getRepository(FinancialReview).countBy({ orderId: second.order.id })).toBe(1);
    expect((await reloadOrder(second.order.id)).paymentStatus).toBe(OrderPaymentStatus.FINANCIAL_REVIEW);
  });

  test('payment_resolution_required accepts a late verified payment while reservation is held', async () => {
    const context = await createCheckout();
    const started = await start(context);
    await dataSource.getRepository(Order).update(context.order.id, {
      status: OrderStatus.PAYMENT_RESOLUTION_REQUIRED,
      paymentResolutionRequiredAt: new Date(),
      nextPaymentResolutionAt: new Date(Date.now() + 60_000),
      reservationExpiresAt: new Date(Date.now() - 1_000),
    });
    const lateOrder = await reloadOrder(context.order.id);

    await payments.handleSepCallback(callback(lateOrder, started.redirect.fields.Token, 'late-payment'));
    await drainUntil(async () => (await reloadOrder(context.order.id)).status === OrderStatus.PAID);
    expect(await reloadProduct(context.product.id)).toMatchObject({ stock: 4, reservedStock: 0 });
  });

  test('an older late-success attempt is reversed after a newer attempt paid the order', async () => {
    const context = await createCheckout();
    const firstStart = await start(context);
    await payments.handleSepCallback(callback(context.order, firstStart.redirect.fields.Token, 'first-failed', {
      State: 'Failed', Status: '3', RefNum: '',
    }));
    await drainUntil(async () => (await transactionFor(context.order.id)).status === PaymentAttemptStatus.FAILED_CONFIRMED);
    const secondStart = await payments.retrySepPayment(context.order.id, context.user.id, { requestId: 'duplicate-charge-retry' });
    await payments.handleSepCallback(callback(context.order, secondStart.redirect.fields.Token, 'new-charge'));
    await drainUntil(async () => (await reloadOrder(context.order.id)).status === OrderStatus.PAID);

    await payments.handleSepCallback(callback(context.order, firstStart.redirect.fields.Token, 'old-late-charge'));
    await drainUntil(async () => {
      const attempts = await attemptsFor(context.order.id);
      return attempts[0].status === PaymentAttemptStatus.REVERSED;
    });
    expect(await reloadProduct(context.product.id)).toMatchObject({ stock: 4, reservedStock: 0 });
    const paidOrderAfterExtraReverse = await reloadOrder(context.order.id);
    expect(paidOrderAfterExtraReverse.status).toBe(OrderStatus.PAID);
    expect(paidOrderAfterExtraReverse.paymentStatus).toBe(OrderPaymentStatus.PAID);
    expect(sep.reverseCount).toBe(1);
  });

  test('Reverse business failure retries and later business success completes it', async () => {
    const context = await createCheckout();
    const started = await start(context);
    sep.reverseSuccess = false;
    sep.reverseResultCode = 12;
    await payments.handleSepCallback(callback(context.order, started.redirect.fields.Token, 'reverse-business-retry', {
      Amount: String(BigInt(context.order.amountRial) + 10n),
    }));
    await drainUntil(async () => (await transactionFor(context.order.id)).status === PaymentAttemptStatus.REVERSE_RETRY_PENDING);

    sep.reverseSuccess = true;
    sep.reverseResultCode = 0;
    await forceAttemptDue(context.order.id);
    await reconciliation.runOnce();
    expect((await transactionFor(context.order.id)).status).toBe(PaymentAttemptStatus.REVERSED);
    expect(await reloadProduct(context.product.id)).toMatchObject({ stock: 5, reservedStock: 0 });
    expect((await reloadOrder(context.order.id)).paymentStatus).toBe(OrderPaymentStatus.REVERSED);
    const reversed = await transactionFor(context.order.id);
    expect(reversed.reverseAttemptCount).toBe(2);
    expect(reversed.reverseOperationKey).toBe(
      `sep:reverse:${reversed.id}:2`,
    );
    expect(sep.reverseCount).toBe(2);
  });

  test('Reverse HTTP/business success without matching reference is not accepted', async () => {
    const context = await createCheckout();
    const started = await start(context);
    sep.reverseReferenceMissing = true;
    await payments.handleSepCallback(callback(context.order, started.redirect.fields.Token, 'reverse-missing-reference', {
      Amount: String(BigInt(context.order.amountRial) + 10n),
    }));
    await drainUntil(async () => (await transactionFor(context.order.id)).status === PaymentAttemptStatus.REVERSE_RETRY_PENDING);
    expect(sep.reverseCount).toBe(1);
    expect((await reloadOrder(context.order.id)).status).not.toBe(OrderStatus.PAID);
  });

  test('Reverse timeout retries and later success completes it', async () => {
    const context = await createCheckout();
    const started = await start(context);
    sep.reverseDelayMs = 1_100;
    await payments.handleSepCallback(callback(context.order, started.redirect.fields.Token, 'reverse-timeout-retry', {
      Amount: String(BigInt(context.order.amountRial) + 10n),
    }));
    await drainUntil(async () => (await transactionFor(context.order.id)).status === PaymentAttemptStatus.REVERSE_RETRY_PENDING);

    sep.reverseDelayMs = 0;
    await forceAttemptDue(context.order.id);
    await reconciliation.runOnce();
    expect((await transactionFor(context.order.id)).status).toBe(PaymentAttemptStatus.REVERSED);
  });

  test('Verify retry exhaustion creates Manual Financial Review', async () => {
    const context = await createCheckout();
    const started = await start(context);
    sep.verifyHttpFailures = 5;
    await payments.handleSepCallback(callback(context.order, started.redirect.fields.Token, 'verify-exhaustion'));
    await reconciliation.runOnce();
    for (let index = 1; index < 5; index += 1) {
      await forceAttemptDue(context.order.id);
      await reconciliation.runOnce();
    }
    expect((await transactionFor(context.order.id)).status).toBe(PaymentAttemptStatus.MANUAL_REVIEW);
    expect(await dataSource.getRepository(FinancialReview).countBy({ orderId: context.order.id })).toBe(1);
  });

  test('successful browser callback without RefNum is never forgotten as failed', async () => {
    const context = await createCheckout();
    const started = await start(context);
    await payments.handleSepCallback(callback(context.order, started.redirect.fields.Token, 'missing-reference', {
      RefNum: '', State: 'OK', Status: '2',
    }));
    await drainUntil(async () => (await transactionFor(context.order.id)).status === PaymentAttemptStatus.MANUAL_REVIEW);
    expect((await reloadOrder(context.order.id)).paymentStatus).toBe(OrderPaymentStatus.FINANCIAL_REVIEW);
  });

  test('transactional Outbox remains idempotent across callback replay', async () => {
    const context = await createCheckout();
    const started = await start(context);
    const payload = callback(context.order, started.redirect.fields.Token, 'outbox-replay');
    await payments.handleSepCallback(payload);
    await drainUntil(async () => (await reloadOrder(context.order.id)).status === OrderStatus.PAID);
    await payments.handleSepCallback(payload);
    await reconciliation.runOnce();
    const events = await dataSource.getRepository(OutboxEvent).findBy({ aggregateId: context.order.id });
    expect(events.filter((event) => event.eventType === 'order.paid')).toHaveLength(1);
    expect(events.filter((event) => event.eventType === 'inventory.committed')).toHaveLength(1);
  });

  test('Callback Replay is harmless and does not commit stock again', async () => {
    const context = await createCheckout();
    const started = await start(context);
    const payload = callback(
      context.order,
      started.redirect.fields.Token,
      'replay-1',
    );

    const first = await payments.handleSepCallback(payload);
    await drainUntil(async () => (await reloadOrder(context.order.id)).status === OrderStatus.PAID);
    const productAfterFirst = await reloadProduct(context.product.id);
    const second = await payments.handleSepCallback(payload);
    const productAfterSecond = await reloadProduct(context.product.id);

    expect(first.state).toBe('pending');
    expect(second.state).toBe('pending');
    expect(productAfterSecond.stock).toBe(productAfterFirst.stock);
    expect(productAfterSecond.reservedStock).toBe(
      productAfterFirst.reservedStock,
    );
    const events = await dataSource
      .getRepository(PaymentCallbackEvent)
      .find({ order: { id: 'ASC' } });
    expect(events).toHaveLength(1);
    expect(await dataSource.getRepository(PaymentCallbackInbox).count()).toBe(1);
  });

  test('Amount Mismatch is rejected and reversed without committing inventory', async () => {
    const context = await createCheckout();
    const started = await start(context);

    const outcome = await payments.handleSepCallback(
      callback(
        context.order,
        started.redirect.fields.Token,
        'amount-mismatch-1',
        { Amount: String(BigInt(context.order.amountRial) + 10n) },
      ),
    );

    expect(outcome.state).toBe('pending');
    await drainUntil(() => Promise.resolve(sep.reverseCount === 1));
    expect(sep.reverseCount).toBe(1);
    const transaction = await transactionFor(context.order.id);
    expect(transaction.status).toBe(PaymentAttemptStatus.REVERSED);
    expect(transaction.errorCode).toBe('AMOUNT_MISMATCH');
    const product = await reloadProduct(context.product.id);
    expect(product.stock).toBe(5);
    expect(product.reservedStock).toBe(0);
    const reversedOrder = await reloadOrder(context.order.id);
    expect(reversedOrder.status).toBe(OrderStatus.EXPIRED);
    expect(reversedOrder.paymentStatus).toBe(OrderPaymentStatus.REVERSED);
  });

  test('an unknown Token cannot be attached to a known order without a server receipt', async () => {
    const context = await createCheckout();
    await start(context);
    await payments.handleSepCallback({
      method: 'POST', query: {}, body: {
        Token: 'attacker-supplied-token',
        State: 'OK', Status: '2', TerminalId: '15445928',
        Amount: context.order.amountRial, ResNum: context.order.orderNumber,
        RefNum: 'attacker-reference', RRN: 'attacker-rrn', TraceNo: '1',
      },
    });
    await reconciliation.runOnce();
    expect(await attemptsFor(context.order.id)).toHaveLength(1);
    expect(await dataSource.getRepository(FinancialReview).countBy({ orderId: context.order.id })).toBe(0);
  });

  test('Unknown Token is recorded without touching an order', async () => {
    const outcome = await payments.handleSepCallback({
      method: 'POST',
      query: {},
      body: {
        Token: 'unknown-token',
        State: 'OK',
        Status: '2',
      },
    });

    expect(outcome).toEqual({ orderNumber: null, state: 'unknown' });
    await reconciliation.runOnce();
    const events = await dataSource
      .getRepository(PaymentCallbackEvent)
      .find();
    expect(events).toHaveLength(1);
    expect(events[0].paymentTransactionId).toBeNull();
  });

  test('Retry creates the next attempt after a token failure', async () => {
    const context = await createCheckout();
    sep.tokenFailure = true;
    await expect(start(context)).rejects.toBeDefined();
    sep.tokenFailure = false;

    const retried = await payments.retrySepPayment(
      context.order.id,
      context.user.id,
      { requestId: 'integration-retry' },
    );

    expect(retried.attemptNumber).toBe(2);
    const attempts = await attemptsFor(context.order.id);
    expect(attempts.map((attempt) => attempt.attemptNumber)).toEqual([1, 2]);
    expect(attempts.map((attempt) => attempt.status)).toEqual([
      PaymentAttemptStatus.FAILED,
      PaymentAttemptStatus.REDIRECTED,
    ]);
  });

  test('Retry سفارش Paid is rejected', async () => {
    const context = await createCheckout();
    const started = await start(context);
    await payments.handleSepCallback(
      callback(context.order, started.redirect.fields.Token, 'paid-retry-1'),
    );
    await drainUntil(async () => (await reloadOrder(context.order.id)).status === OrderStatus.PAID);

    let error: unknown;
    try {
      await payments.retrySepPayment(
        context.order.id,
        context.user.id,
        { requestId: 'paid-retry' },
      );
    } catch (caught) {
      error = caught;
    }

    expect(exceptionCode(error)).toBe('ORDER_ALREADY_PAID');
    expect(await attemptsFor(context.order.id)).toHaveLength(1);
  });

  test('Concurrent retry coalesces into one next attempt and one SEP Token request', async () => {
    const context = await createCheckout();
    sep.tokenFailure = true;
    await expect(start(context)).rejects.toBeDefined();
    sep.tokenFailure = false;
    const tokenCallsBeforeRetry = sep.tokenCount;

    const outcomes = await Promise.allSettled([
      payments.retrySepPayment(
        context.order.id,
        context.user.id,
        { requestId: 'concurrent-retry-a' },
      ),
      payments.retrySepPayment(
        context.order.id,
        context.user.id,
        { requestId: 'concurrent-retry-b' },
      ),
    ]);

    const fulfilled = outcomes.filter(
      (outcome): outcome is PromiseFulfilledResult<Awaited<ReturnType<PaymentsService['retrySepPayment']>>> =>
        outcome.status === 'fulfilled',
    );
    const rejected = outcomes.filter(
      (outcome): outcome is PromiseRejectedResult => outcome.status === 'rejected',
    );

    // PostgreSQL row locking may let the second request observe the completed
    // redirect and coalesce onto it, or observe the in-flight attempt and reject
    // it. Both are safe. The invariant is one bank Token and one Attempt number.
    expect(fulfilled.length).toBeGreaterThanOrEqual(1);
    for (const outcome of rejected) {
      expect(exceptionCode(outcome.reason)).toBe('PAYMENT_ATTEMPT_IN_PROGRESS');
    }
    expect(new Set(fulfilled.map((outcome) => outcome.value.paymentTransactionId)).size).toBe(1);
    expect(new Set(fulfilled.map((outcome) => outcome.value.attemptNumber))).toEqual(new Set([2]));
    expect(new Set(fulfilled.map((outcome) => outcome.value.redirect.fields.Token)).size).toBe(1);
    expect(sep.tokenCount).toBe(tokenCallsBeforeRetry + 1);

    const attempts = await attemptsFor(context.order.id);
    expect(attempts.map((attempt) => attempt.attemptNumber)).toEqual([1, 2]);
    expect(new Set(attempts.map((attempt) => attempt.attemptNumber)).size).toBe(2);
  });

  test('Payment finalization and expiry race reaches one consistent terminal state', async () => {
    const context = await createCheckout();
    const started = await start(context);
    const expiredAt = new Date(Date.now() + 30_000);
    await dataSource.getRepository(Order).update(context.order.id, {
      reservationExpiresAt: expiredAt,
    });

    const [callbackOutcome, expiryOutcome] = await Promise.allSettled([
      payments.handleSepCallback(
        callback(context.order, started.redirect.fields.Token, 'expiry-race-1'),
      ),
      lifecycle.expire(context.order.id, new Date(Date.now() + 60_000)),
    ]);

    expect([callbackOutcome.status, expiryOutcome.status]).toContain('fulfilled');
    const order = await reloadOrder(context.order.id);
    const product = await reloadProduct(context.product.id);
    expect(
      [OrderStatus.PAID, OrderStatus.EXPIRED, OrderStatus.PAYMENT_RESOLUTION_REQUIRED],
    ).toContain(order.status);
    if (order.status === OrderStatus.PAID) {
      expect(product).toMatchObject({ stock: 4, reservedStock: 0 });
    } else if (order.status === OrderStatus.EXPIRED) {
      expect(product).toMatchObject({ stock: 5, reservedStock: 0 });
    } else {
      expect(product).toMatchObject({ stock: 5, reservedStock: 1 });
    }
    expect(product.stock).toBeGreaterThanOrEqual(0);
    expect(product.reservedStock).toBeGreaterThanOrEqual(0);
  });

  async function createCheckout(
    quantity = 1,
  ): Promise<{ user: User; product: Product; order: Order }> {
    const user = await seedUser(dataSource);
    const product = await seedProduct(dataSource, { stock: 5 });
    const result = await orders.checkout(
      user.id,
      await quotedCheckoutInput(orders, product.id, {
        items: [{ productId: product.id, quantity }],
      }),
      { requestId: 'integration-checkout' },
    );
    return {
      user,
      product,
      order: await reloadOrder(result.orderId),
    };
  }

  function start(context: {
    order: Order;
    user: User;
  }) {
    return payments.startSepPayment(
      context.order.id,
      context.user.id,
      { requestId: 'integration-start' },
    );
  }

  function callback(
    order: Order,
    token: string,
    reference: string,
    overrides: Record<string, string> = {},
  ): RawSepCallbackPayload {
    sep.setReceiptFromCallback(token, reference, overrides);
    return {
      method: 'POST',
      query: {},
      body: {
        Token: token,
        State: 'OK',
        Status: '2',
        TerminalId: '15445928',
        Amount: order.amountRial,
        ResNum: order.orderNumber,
        RefNum: reference,
        RRN: `RRN-${reference}`,
        TraceNo: '100428',
        ...overrides,
      },
    };
  }

  function reloadOrder(id: string): Promise<Order> {
    return dataSource.getRepository(Order).findOneByOrFail({ id });
  }

  function reloadProduct(id: number): Promise<Product> {
    return dataSource.getRepository(Product).findOneByOrFail({ id });
  }

  function transactionFor(orderId: string): Promise<PaymentTransaction> {
    return dataSource
      .getRepository(PaymentTransaction)
      .findOneByOrFail({ orderId });
  }

  function attemptsFor(orderId: string): Promise<PaymentTransaction[]> {
    return dataSource.getRepository(PaymentTransaction).find({
      where: { orderId },
      order: { attemptNumber: 'ASC' },
    });
  }

  async function forceAttemptDue(orderId: string): Promise<void> {
    await dataSource.getRepository(PaymentTransaction).update(
      { orderId },
      { nextRetryAt: new Date(Date.now() - 1_000) },
    );
  }

  async function drainUntil(predicate: () => Promise<boolean>): Promise<void> {
    for (let index = 0; index < 20; index += 1) {
      await reconciliation.runOnce();
      if (await predicate()) return;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error(`Payment reconciliation condition was not reached: ${JSON.stringify({
      attempts: (await dataSource.getRepository(PaymentTransaction).find()).map((item) => ({ id: item.id, status: item.status, error: item.lastErrorCode })),
      inbox: (await dataSource.getRepository(PaymentCallbackInbox).find()).map((item) => ({ id: item.id, status: item.status, attempts: item.attemptCount, error: item.lastError })),
    })}`);
  }
});
