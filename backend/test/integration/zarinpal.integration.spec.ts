import type { INestApplication } from '@nestjs/common';
import { DataSource } from 'typeorm';
import request = require('supertest');
import { Order, PaymentTransaction, Product, PaymentCallbackInbox, OutboxEvent, FinancialReview } from '../../src/entities/entities';
import { PaymentsService } from '../../src/payments/payments.service';
import { PaymentReconciliationProcessor } from '../../src/payments/payment-reconciliation.processor';
import { PaymentReverseService } from '../../src/payments/payment-reverse.service';
import { OrdersService } from '../../src/orders/orders.service';
import { ZARINPAL_CONFIG, type ZarinpalConfig } from '../../src/payments/providers/zarinpal/zarinpal.config';
import { ZarinpalClient, ZarinpalClientError } from '../../src/payments/providers/zarinpal/zarinpal.client';
import { PaymentAttemptStatus } from '../../src/common/enums/payment-attempt-status.enum';
import { OrderPaymentStatus } from '../../src/common/enums/payment-status.enum';
import { OrderStatus } from '../../src/common/enums/order-status.enum';
import { quotedCheckoutInput, seedUser, seedProduct } from '../fixtures/core.fixture';
import { createIntegrationApplication } from '../helpers/application';
import { resetIntegrationDatabase } from '../helpers/database';

describe('Zarinpal durable payment flow', () => {
  let app: INestApplication;
  let db: DataSource;
  let payments: PaymentsService;
  let worker: PaymentReconciliationProcessor;
  let client: ZarinpalClient;
  let config: ZarinpalConfig;
  let sequence = 0;
  const bank = new Map<string, string>();

  beforeAll(async () => {
    app = await createIntegrationApplication();
    db = app.get(DataSource);
    payments = app.get(PaymentsService);
    worker = app.get(PaymentReconciliationProcessor);
    client = app.get(ZarinpalClient);
    config = app.get(ZARINPAL_CONFIG);
    Object.assign(config, { enabled: true, merchantId: 'a0000000-0000-4000-8000-000000000001', environment: 'sandbox', paymentUrl: 'https://sandbox.zarinpal.com/pg/StartPay/', callbackUrl: 'http://api.example.test/api/payments/zarinpal/callback' });
  });
  beforeEach(async () => {
    await resetIntegrationDatabase(db);
    bank.clear();
    jest.spyOn(client, 'request').mockImplementation(async () => {
      const authority = `S${String(++sequence).padStart(35, '0')}`;
      bank.set(authority, 'IN_BANK');
      return { data: { code: 100, authority } };
    });
    jest.spyOn(client, 'inquiry').mockImplementation(async (authority) => ({ data: { code: 100, status: bank.get(authority) ?? 'FAILED' } }));
    jest.spyOn(client, 'verify').mockResolvedValue({ data: { code: 100, ref_id: 123456 } });
    jest.spyOn(client, 'reverse').mockImplementation(async (authority) => {
      bank.set(authority, 'REVERSED');
      return { data: { code: 100, message: 'Reversed' } };
    });
  });
  afterAll(async () => { await app?.close(); });

  async function checkout() {
    const user = await seedUser(db);
    const product = await seedProduct(db, { stock: 5 });
    const orders = app.get(OrdersService);
    const result = await orders.checkout(user.id, await quotedCheckoutInput(orders, product.id, { paymentProvider: 'zarinpal' }));
    return { user, product, order: await db.getRepository(Order).findOneByOrFail({ id: result.orderId }) };
  }
  async function start(context: Awaited<ReturnType<typeof checkout>>) {
    const result = await payments.startOrderPayment(context.order.id, context.user.id, { requestId: 'zarinpal-test' });
    const attempt = await db.getRepository(PaymentTransaction).findOneByOrFail({ id: result.paymentTransactionId });
    return { result, attempt, authority: attempt.gatewayToken! };
  }
  async function callback(authority: string, status = 'OK') {
    await payments.handleZarinpalCallback({ method: 'GET', query: { Authority: authority, Status: status }, body: {} });
    await worker.runOnce();
  }
  async function order(id: string) { return db.getRepository(Order).findOneByOrFail({ id }); }
  async function attempt(id: string) { return db.getRepository(PaymentTransaction).findOneByOrFail({ id }); }

  test('start persists provider/Authority and resume reuses GET without another request', async () => {
    const context = await checkout();
    const started = await start(context);
    expect(started.result.provider).toBe('zarinpal');
    expect(started.result.redirect.method).toBe('GET');
    expect(started.attempt.tokenOperationKey).toMatch(/^zarinpal:token:/);
    expect(client.request).toHaveBeenCalledWith(expect.objectContaining({ currency: 'IRR', amount: Number(context.order.amountRial) }));
    expect((await payments.resumeSepPayment(context.order.id, context.user.id)).redirect).toEqual(started.result.redirect);
    expect(client.request).toHaveBeenCalledTimes(1);
    await expect(payments.startSepPayment(context.order.id, context.user.id, { requestId: 'wrong-provider' })).rejects.toThrow();
  });

  test('a different customer cannot start or resume the order', async () => {
    const context = await checkout();
    const stranger = await seedUser(db);
    await expect(payments.startOrderPayment(context.order.id, stranger.id, { requestId: 'stranger' })).rejects.toThrow();
    await expect(payments.resumeSepPayment(context.order.id, stranger.id)).rejects.toThrow();
    expect(client.request).not.toHaveBeenCalled();
  });

  test.each([100, 101])('Verify %i finalizes once and callback replay never commits stock again', async (code) => {
    const context = await checkout();
    const started = await start(context);
    jest.mocked(client.verify).mockResolvedValue({ data: { code, ref_id: 123456 } });
    bank.set(started.authority, 'PAID');
    await callback(started.authority);
    await callback(started.authority);
    expect((await order(context.order.id)).paymentStatus).toBe(OrderPaymentStatus.PAID);
    expect((await attempt(started.attempt.id)).status).toBe(PaymentAttemptStatus.SUCCEEDED);
    expect((await attempt(started.attempt.id)).verifyOperationKey).toMatch(/^zarinpal:verify:/);
    const product = await db.getRepository(Product).findOneByOrFail({ id: context.product.id });
    expect(product.stock).toBe(4);
    expect(product.reservedStock).toBe(0);
    expect(await db.getRepository(OutboxEvent).countBy({ dedupeKey: `payment.succeeded:${started.attempt.id}` })).toBe(1);
    expect(client.verify).toHaveBeenCalledWith(started.authority, Number(context.order.amountRial));
  });

  test('forged NOK cannot override server-confirmed successful payment', async () => {
    const context = await checkout();
    const started = await start(context);
    bank.set(started.authority, 'VERIFIED');
    await callback(started.authority, 'NOK');
    expect((await order(context.order.id)).paymentStatus).toBe(OrderPaymentStatus.PAID);
  });

  test('a server FAILED permits retry on the same order and same provider', async () => {
    const context = await checkout();
    const first = await start(context);
    bank.set(first.authority, 'FAILED');
    await callback(first.authority, 'NOK');
    expect((await attempt(first.attempt.id)).status).toBe(PaymentAttemptStatus.FAILED_CONFIRMED);
    const second = await start(context);
    expect(second.result.attemptNumber).toBe(2);
    expect(second.authority).not.toBe(first.authority);
    expect(second.result.provider).toBe('zarinpal');
    expect(await db.getRepository(Order).count()).toBe(1);
  });

  test('unknown Authority and browser order number cannot bind a victim order', async () => {
    const context = await checkout();
    await payments.handleZarinpalCallback({ method: 'GET', query: { Authority: `S${'9'.repeat(35)}`, Status: 'OK', ResNum: context.order.orderNumber }, body: {} });
    await worker.runOnce();
    expect((await order(context.order.id)).paymentStatus).toBe(OrderPaymentStatus.PENDING);
    expect(client.verify).not.toHaveBeenCalled();
    expect(client.inquiry).not.toHaveBeenCalled();
  });

  test('public callback responds 303 after durable persistence before verification', async () => {
    const context = await checkout();
    const started = await start(context);
    const response = await request(app.getHttpServer()).get('/api/payments/zarinpal/callback').query({ Authority: started.authority, Status: 'OK' });
    expect(response.status).toBe(303);
    expect(response.headers.location).toContain(encodeURIComponent(context.order.orderNumber));
    expect(await db.getRepository(PaymentCallbackInbox).countBy({ provider: 'zarinpal' })).toBe(1);
    expect(client.verify).not.toHaveBeenCalled();
  });

  test('lost callback is recovered by scheduled reconciliation', async () => {
    const context = await checkout();
    const started = await start(context);
    bank.set(started.authority, 'PAID');
    await db.getRepository(PaymentTransaction).update(started.attempt.id, { nextRetryAt: new Date(0) });
    await worker.runOnce();
    expect((await order(context.order.id)).paymentStatus).toBe(OrderPaymentStatus.PAID);
  });

  test('timeout after charge remains unresolved and a later 101 recovers it', async () => {
    const context = await checkout();
    const started = await start(context);
    bank.set(started.authority, 'PAID');
    jest.mocked(client.verify).mockRejectedValueOnce(new ZarinpalClientError('ZARINPAL_TIMEOUT', 'timeout', true));
    await callback(started.authority);
    expect((await attempt(started.attempt.id)).status).toBe(PaymentAttemptStatus.VERIFY_RETRY_PENDING);
    await expect(start(context)).rejects.toThrow();
    jest.mocked(client.verify).mockResolvedValue({ data: { code: 101, ref_id: 123456 } });
    await db.getRepository(PaymentTransaction).update(started.attempt.id, { nextRetryAt: new Date(0) });
    await worker.runOnce();
    expect((await order(context.order.id)).paymentStatus).toBe(OrderPaymentStatus.PAID);
  });

  test('amount mismatch after charge enters financial review and prevents retry', async () => {
    const context = await checkout();
    const started = await start(context);
    bank.set(started.authority, 'PAID');
    jest.mocked(client.verify).mockRejectedValue(new ZarinpalClientError('ZARINPAL_-50', 'amount mismatch'));
    await callback(started.authority);
    expect((await attempt(started.attempt.id)).status).toBe(PaymentAttemptStatus.MANUAL_REVIEW);
    expect(await db.getRepository(FinancialReview).countBy({ paymentTransactionId: started.attempt.id })).toBe(1);
    await expect(start(context)).rejects.toThrow();
    // Replayed public callbacks cannot bypass a manual-review decision.
    await callback(started.authority);
    expect(client.verify).toHaveBeenCalledTimes(1);
  });

  test('late charge on expired reservation is reversed without committing stock', async () => {
    const context = await checkout();
    const started = await start(context);
    bank.set(started.authority, 'PAID');
    await db.getRepository(Order).update(context.order.id, { status: OrderStatus.EXPIRED, reservationExpiresAt: new Date(0) });
    await callback(started.authority);
    expect(client.reverse).toHaveBeenCalledWith(started.authority);
    expect((await attempt(started.attempt.id)).status).toBe(PaymentAttemptStatus.REVERSED);
    expect((await db.getRepository(Product).findOneByOrFail({ id: context.product.id })).stock).toBe(5);
  });

  test('lost Reverse response is recovered by inquiry instead of sending Reverse twice', async () => {
    const context = await checkout();
    const started = await start(context);
    bank.set(started.authority, 'PAID');
    jest.mocked(client.reverse).mockImplementationOnce(async (authority) => {
      bank.set(authority, 'REVERSED');
      throw new ZarinpalClientError('ZARINPAL_TIMEOUT', 'timeout', true);
    });
    await db.getRepository(Order).update(context.order.id, { status: OrderStatus.EXPIRED, reservationExpiresAt: new Date(0) });
    await callback(started.authority);
    expect((await attempt(started.attempt.id)).status).toBe(PaymentAttemptStatus.REVERSE_RETRY_PENDING);
    await db.getRepository(PaymentTransaction).update(started.attempt.id, { nextRetryAt: new Date(0) });
    await worker.runOnce();
    expect((await attempt(started.attempt.id)).status).toBe(PaymentAttemptStatus.REVERSED);
    expect(client.reverse).toHaveBeenCalledTimes(1);
  });

  test('merchant change blocks reuse of an outstanding Authority', async () => {
    const context = await checkout();
    const started = await start(context);
    const original = config.merchantId;
    config.merchantId = 'b0000000-0000-4000-8000-000000000002';
    try {
      await expect(payments.resumeSepPayment(context.order.id, context.user.id)).rejects.toThrow();
      await worker.reconcileAttempt(started.attempt.id);
      expect((await attempt(started.attempt.id)).status).toBe(PaymentAttemptStatus.MANUAL_REVIEW);
    } finally { config.merchantId = original; }
  });

  test('a failed request without Authority permits explicit retry without a second order', async () => {
    const context = await checkout();
    jest.mocked(client.request).mockRejectedValueOnce(new ZarinpalClientError('ZARINPAL_TIMEOUT', 'timeout', true));
    await expect(start(context)).rejects.toThrow();
    const next = await start(context);
    expect(next.result.attemptNumber).toBe(2);
    expect(await db.getRepository(Order).count()).toBe(1);
    expect(await db.getRepository(PaymentTransaction).count()).toBe(2);
  });

  test('expired local redirect never permits a fresh payment while bank status is unresolved', async () => {
    const context = await checkout();
    const started = await start(context);
    await db.getRepository(PaymentTransaction).update(started.attempt.id, { tokenExpiresAt: new Date(0) });
    await expect(start(context)).rejects.toThrow();
    expect(client.request).toHaveBeenCalledTimes(1);
    expect(await db.getRepository(PaymentTransaction).count()).toBe(1);
  });

  test('IN_BANK never verifies or marks a payment failed from browser NOK', async () => {
    const context = await checkout();
    const started = await start(context);
    await callback(started.authority, 'NOK');
    expect(client.verify).not.toHaveBeenCalled();
    expect((await attempt(started.attempt.id)).status).toBe(PaymentAttemptStatus.VERIFY_RETRY_PENDING);
    await expect(start(context)).rejects.toThrow();
  });

  test('Verify 101 without ref_id cannot finalize an order', async () => {
    const context = await checkout();
    const started = await start(context);
    bank.set(started.authority, 'VERIFIED');
    jest.mocked(client.verify).mockResolvedValue({ data: { code: 101 } });
    await callback(started.authority);
    expect((await order(context.order.id)).paymentStatus).not.toBe(OrderPaymentStatus.PAID);
    expect((await attempt(started.attempt.id)).status).toBe(PaymentAttemptStatus.VERIFY_RETRY_PENDING);
  });

  test('Reverse IP rejection creates financial review and retains inventory', async () => {
    const context = await checkout();
    const started = await start(context);
    bank.set(started.authority, 'PAID');
    jest.mocked(client.reverse).mockRejectedValue(new ZarinpalClientError('ZARINPAL_-62', 'IP not configured'));
    await db.getRepository(Order).update(context.order.id, { status: OrderStatus.EXPIRED, reservationExpiresAt: new Date(0) });
    await callback(started.authority);
    expect((await attempt(started.attempt.id)).status).toBe(PaymentAttemptStatus.MANUAL_REVIEW);
    expect((await db.getRepository(Product).findOneByOrFail({ id: context.product.id })).reservedStock).toBe(1);
  });

  test('a finalized winning payment cannot use direct Reverse as an order refund', async () => {
    const context = await checkout();
    const started = await start(context);
    bank.set(started.authority, 'PAID');
    await callback(started.authority);
    await expect(app.get(PaymentReverseService).request(started.attempt.id, 'ADMIN_REVERSE_REQUESTED')).rejects.toThrow();
    expect(client.reverse).not.toHaveBeenCalled();
    expect((await order(context.order.id)).paymentStatus).toBe(OrderPaymentStatus.PAID);
  });
});
