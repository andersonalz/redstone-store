import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import {
  exceptionCode,
  Order,
  OrderItem,
  Product,
  quotedCheckoutInput,
  seedCoupon,
  seedPaymentAttempt,
  seedProduct,
  seedUser,
} from '../fixtures/core.fixture';
import { OrdersService } from '../../src/orders/orders.service';
import {
  CheckoutIdempotencyRecord,
  CheckoutQuoteRecord,
  CouponReservation,
  InventoryMovement,
  InventoryReservationLine,
  PaymentIntent,
} from '../../src/entities/entities';
import { InventoryReservationStatus } from '../../src/common/enums/inventory-reservation-status.enum';
import { PaymentAttemptStatus } from '../../src/common/enums/payment-attempt-status.enum';
import { InventoryReservationService } from '../../src/orders/inventory-reservation.service';
import { createIntegrationApplication } from '../helpers/application';
import { resetIntegrationDatabase } from '../helpers/database';
import { issueCsrf, ORIGIN } from '../helpers/http';

describe('P0 Checkout with PostgreSQL transactions', () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let orders: OrdersService;
  let inventory: InventoryReservationService;

  beforeAll(async () => {
    app = await createIntegrationApplication();
    dataSource = app.get(DataSource);
    orders = app.get(OrdersService);
    inventory = app.get(InventoryReservationService);
  });

  beforeEach(async () => {
    await resetIntegrationDatabase(dataSource);
  });

  afterAll(async () => {
    await app.close();
  });

  test('Quote معتبر uses current product and shipping prices', async () => {
    const product = await seedProduct(dataSource, {
      priceToman: 250_000,
      stock: 3,
    });

    const quote = await orders.quote({
      items: [{ productId: product.id, quantity: 2 }],
      shippingMethod: 'post',
    });

    expect(quote).toMatchObject({
      canonicalVersion: 1,
      subtotalToman: 500_000,
      shippingToman: 120_000,
      discountToman: 0,
      totalToman: 620_000,
    });
    expect(quote.quoteId).toMatch(/^[0-9a-f-]{36}$/);
    expect(quote.quoteHash).toMatch(/^[0-9a-f]{64}$/);
    expect(new Date(quote.expiresAt).getTime()).toBeGreaterThan(Date.now());
  });

  test('Shipping Method نامعتبر is rejected by the HTTP contract', async () => {
    const product = await seedProduct(dataSource);
    const csrf = await issueCsrf(app);

    const response = await request(app.getHttpServer())
      .post('/api/checkout/quote')
      .set('Origin', ORIGIN)
      .set('X-CSRF-Token', csrf.csrfToken)
      .set('Cookie', csrf.csrfCookie)
      .send({
        items: [{ productId: product.id, quantity: 1 }],
        shippingMethod: 'pickup',
      })
      .expect(400);

    expect(response.body.message).toEqual(
      expect.arrayContaining([
        expect.stringContaining('shippingMethod'),
      ]),
    );
  });

  test('price change after accepted quote returns QUOTE_CHANGED without creating an order', async () => {
    const product = await seedProduct(dataSource, { priceToman: 100_000 });
    const user = await seedUser(dataSource);
    const input = await quotedCheckoutInput(orders, product.id);
    await dataSource.getRepository(Product).update(product.id, {
      priceToman: 125_000,
    });

    let error: unknown;
    try {
      await orders.checkout(user.id, input);
    } catch (caught) {
      error = caught;
    }

    expect(exceptionCode(error)).toBe('QUOTE_CHANGED');
    expect(await dataSource.getRepository(Order).count()).toBe(0);
    expect(await dataSource.getRepository(InventoryReservationLine).count()).toBe(0);
  });

  test('expired accepted quote returns QUOTE_EXPIRED and a persisted replacement quote', async () => {
    const product = await seedProduct(dataSource);
    const user = await seedUser(dataSource);
    const input = await quotedCheckoutInput(orders, product.id);
    await dataSource.getRepository(CheckoutQuoteRecord).update(
      input.acceptedQuoteId,
      { expiresAt: new Date(Date.now() - 1_000) },
    );

    let error: unknown;
    try {
      await orders.checkout(user.id, input);
    } catch (caught) {
      error = caught;
    }

    expect(exceptionCode(error)).toBe('QUOTE_EXPIRED');
    expect(await dataSource.getRepository(Order).count()).toBe(0);
    expect(await dataSource.getRepository(CheckoutQuoteRecord).count()).toBe(2);
  });

  test('موجودی ناکافی aborts the transaction without an order', async () => {
    const product = await seedProduct(dataSource, { stock: 1 });
    const user = await seedUser(dataSource);

    let error: unknown;
    try {
      await orders.checkout(
        user.id,
        await quotedCheckoutInput(orders, product.id, {
          items: [{ productId: product.id, quantity: 2 }],
        }),
      );
    } catch (caught) {
      error = caught;
    }

    expect(exceptionCode(error)).toBe('INSUFFICIENT_STOCK');
    expect(await dataSource.getRepository(Order).count()).toBe(0);
    expect(
      (await dataSource.getRepository(Product).findOneByOrFail({
        id: product.id,
      })).reservedStock,
    ).toBe(0);
  });

  test('pre-commit business failure does not poison the Idempotency Key', async () => {
    const product = await seedProduct(dataSource, { stock: 1 });
    const user = await seedUser(dataSource);
    const firstInput = await quotedCheckoutInput(orders, product.id, {
      items: [{ productId: product.id, quantity: 2 }],
    });

    let firstError: unknown;
    try {
      await orders.checkout(user.id, firstInput);
    } catch (caught) {
      firstError = caught;
    }
    expect(exceptionCode(firstError)).toBe('INSUFFICIENT_STOCK');
    expect(await dataSource.getRepository(CheckoutIdempotencyRecord).count()).toBe(0);

    await dataSource.getRepository(Product).update(product.id, { stock: 2 });
    const retryInput = await quotedCheckoutInput(orders, product.id, {
      items: [{ productId: product.id, quantity: 2 }],
      idempotencyKey: firstInput.idempotencyKey,
    });
    const result = await orders.checkout(user.id, retryInput);

    expect(result.orderId).toBeDefined();
    expect(await dataSource.getRepository(Order).count()).toBe(1);
    expect(await dataSource.getRepository(CheckoutIdempotencyRecord).count()).toBe(1);
  });

  test('Duplicate Product Lines are aggregated before stock reservation', async () => {
    const product = await seedProduct(dataSource, { stock: 5 });
    const user = await seedUser(dataSource);

    const result = await orders.checkout(
      user.id,
      await quotedCheckoutInput(orders, product.id, {
        items: [
          { productId: product.id, quantity: 1 },
          { productId: product.id, quantity: 2 },
        ],
      }),
    );

    const lines = await dataSource.getRepository(OrderItem).findBy({
      orderId: result.orderId,
    });
    expect(lines).toHaveLength(1);
    expect(lines[0].quantity).toBe(3);
    expect(lines[0].lineTotalToman).toBe('300000');
    expect(await dataSource.getRepository(PaymentIntent).countBy({
      orderId: result.orderId,
    })).toBe(1);
    expect(
      (await dataSource.getRepository(Product).findOneByOrFail({
        id: product.id,
      })).reservedStock,
    ).toBe(3);
  });

  test('Double Submit with an Idempotency Key returns one order and reserves once', async () => {
    const product = await seedProduct(dataSource, { stock: 2 });
    const user = await seedUser(dataSource);
    const input = await quotedCheckoutInput(orders, product.id);

    const [first, second] = await Promise.all([
      orders.checkout(user.id, input),
      orders.checkout(user.id, input),
    ]);

    expect(second.orderId).toBe(first.orderId);
    expect(await dataSource.getRepository(Order).count()).toBe(1);
    expect(
      (await dataSource.getRepository(Product).findOneByOrFail({
        id: product.id,
      })).reservedStock,
    ).toBe(1);
  });

  test('concurrent Same Key with different payload commits one Order and rejects the other', async () => {
    const product = await seedProduct(dataSource, { stock: 2 });
    const user = await seedUser(dataSource);
    const input = await quotedCheckoutInput(orders, product.id);
    const outcomes = await Promise.allSettled([
      orders.checkout(user.id, input),
      orders.checkout(user.id, {
        ...input,
        address: { ...input.address, unit: '۹' },
      }),
    ]);

    expect(outcomes.filter((outcome) => outcome.status === 'fulfilled')).toHaveLength(1);
    const rejected = outcomes.find(
      (outcome): outcome is PromiseRejectedResult => outcome.status === 'rejected',
    );
    expect(exceptionCode(rejected?.reason)).toBe('IDEMPOTENCY_KEY_PAYLOAD_MISMATCH');
    expect(await dataSource.getRepository(Order).count()).toBe(1);
    expect((await dataSource.getRepository(Product).findOneByOrFail({
      id: product.id,
    })).reservedStock).toBe(1);
  });

  test('Same Key + Different Payload is rejected with 409 semantics', async () => {
    const product = await seedProduct(dataSource, { stock: 2 });
    const user = await seedUser(dataSource);
    const input = await quotedCheckoutInput(orders, product.id);
    await orders.checkout(user.id, input);

    let error: unknown;
    try {
      await orders.checkout(user.id, {
        ...input,
        address: { ...input.address, unit: '۲' },
      });
    } catch (caught) {
      error = caught;
    }

    expect(exceptionCode(error)).toBe('IDEMPOTENCY_KEY_PAYLOAD_MISMATCH');
    expect(await dataSource.getRepository(Order).count()).toBe(1);
  });

  test('Same Key + Different accepted quote is rejected as an idempotency mismatch', async () => {
    const product = await seedProduct(dataSource, { stock: 3 });
    const user = await seedUser(dataSource);
    const input = await quotedCheckoutInput(orders, product.id);
    await orders.checkout(user.id, input);
    const nextQuote = await orders.quote({
      items: input.items,
      shippingMethod: input.shippingMethod,
    });

    let error: unknown;
    try {
      await orders.checkout(user.id, {
        ...input,
        acceptedQuoteId: nextQuote.quoteId,
        acceptedQuoteHash: nextQuote.quoteHash,
      });
    } catch (caught) {
      error = caught;
    }

    expect(exceptionCode(error)).toBe('IDEMPOTENCY_KEY_PAYLOAD_MISMATCH');
    expect(await dataSource.getRepository(Order).count()).toBe(1);
  });

  test('response lost after commit replays byte-for-byte after catalog changes', async () => {
    const product = await seedProduct(dataSource, { stock: 2, priceToman: 175_000 });
    const user = await seedUser(dataSource);
    const input = await quotedCheckoutInput(orders, product.id);
    const first = await orders.checkout(user.id, input);

    await dataSource.getRepository(Product).update(product.id, {
      title: 'Changed catalog title',
      priceToman: 999_000,
    });
    const replay = await orders.checkout(user.id, input);
    const snapshot = await orders.getCheckoutSnapshot(user.id, first.orderNumber);

    expect(replay).toEqual(first);
    expect(snapshot).toEqual(first);
    expect(first.checkoutCanonicalVersion).toBe(1);
    expect(snapshot.items[0]).toMatchObject({
      title: product.title,
      unitPriceToman: 175_000,
    });
    const record = await dataSource
      .getRepository(CheckoutIdempotencyRecord)
      .findOneByOrFail({ orderId: first.orderId });
    expect(record.statusCode).toBe(201);
    expect(record.responseSnapshot).toEqual(first);
  });

  test('Reservation ledger reconciles exactly with products.reservedStock', async () => {
    const product = await seedProduct(dataSource, { stock: 4 });
    const user = await seedUser(dataSource);
    const checkout = await orders.checkout(
      user.id,
      await quotedCheckoutInput(orders, product.id, {
        items: [{ productId: product.id, quantity: 3 }],
      }),
    );

    const line = await dataSource
      .getRepository(InventoryReservationLine)
      .findOneByOrFail({ orderId: checkout.orderId, productId: product.id });
    const saved = await dataSource.getRepository(Product).findOneByOrFail({
      id: product.id,
    });
    expect(line.quantity).toBe(3);
    expect(line.status).toBe(InventoryReservationStatus.RESERVED);
    expect(saved.reservedStock).toBe(3);
    expect(await dataSource.getRepository(InventoryMovement).countBy({
      orderId: checkout.orderId,
    })).toBe(1);
    expect(await inventory.reconcileReservedStock()).toEqual([]);
  });

  test('Cancel for recheckout releases stock and allows a new immutable order', async () => {
    const product = await seedProduct(dataSource, { stock: 2 });
    const user = await seedUser(dataSource);
    const first = await orders.checkout(
      user.id,
      await quotedCheckoutInput(orders, product.id),
    );

    const canceled = await orders.cancelForRecheckout(
      user.id,
      first.orderId,
      { requestId: 'cancel-for-recheckout' },
    );
    expect(canceled.status).toBe('canceled');
    expect((await dataSource.getRepository(Product).findOneByOrFail({
      id: product.id,
    })).reservedStock).toBe(0);

    const second = await orders.checkout(
      user.id,
      await quotedCheckoutInput(orders, product.id),
    );
    expect(second.orderId).not.toBe(first.orderId);
    expect(await dataSource.getRepository(Order).count()).toBe(2);
  });

  test('Cancel for recheckout after bank token is blocked without releasing inventory', async () => {
    const product = await seedProduct(dataSource, { stock: 2 });
    const user = await seedUser(dataSource);
    const checkout = await orders.checkout(
      user.id,
      await quotedCheckoutInput(orders, product.id),
    );
    await seedPaymentAttempt(
      dataSource,
      await dataSource.getRepository(Order).findOneByOrFail({ id: checkout.orderId }),
      {
      status: PaymentAttemptStatus.TOKEN_RECEIVED,
      gatewayToken: 'active-bank-token',
      redirectUrl: 'https://sep.shaparak.ir/OnlinePG/OnlinePG',
      tokenReceivedAt: new Date(),
      failedAt: null,
      errorCode: null,
      errorMessage: null,
      },
    );

    let error: unknown;
    try {
      await orders.cancelForRecheckout(user.id, checkout.orderId, {
        requestId: 'blocked-cancel',
      });
    } catch (caught) {
      error = caught;
    }

    expect(exceptionCode(error)).toBe('PAYMENT_IN_PROGRESS');
    expect((await dataSource.getRepository(Order).findOneByOrFail({
      id: checkout.orderId,
    })).status).toBe('pending_payment');
    expect((await dataSource.getRepository(Product).findOneByOrFail({
      id: product.id,
    })).reservedStock).toBe(1);
  });

  test('دو Checkout هم‌زمان cannot oversell the last available unit', async () => {
    const product = await seedProduct(dataSource, { stock: 1 });
    const [firstUser, secondUser] = await Promise.all([
      seedUser(dataSource),
      seedUser(dataSource),
    ]);

    const [firstInput, secondInput] = await Promise.all([
      quotedCheckoutInput(orders, product.id),
      quotedCheckoutInput(orders, product.id),
    ]);
    const outcomes = await Promise.allSettled([
      orders.checkout(firstUser.id, firstInput),
      orders.checkout(secondUser.id, secondInput),
    ]);

    expect(outcomes.filter((outcome) => outcome.status === 'fulfilled')).toHaveLength(1);
    const rejected = outcomes.find(
      (outcome): outcome is PromiseRejectedResult =>
        outcome.status === 'rejected',
    );
    expect(exceptionCode(rejected?.reason)).toBe('INSUFFICIENT_STOCK');
    expect(await dataSource.getRepository(Order).count()).toBe(1);
    const saved = await dataSource.getRepository(Product).findOneByOrFail({
      id: product.id,
    });
    expect(saved.reservedStock).toBe(1);
    expect(saved.stock - saved.reservedStock).toBe(0);
  });

  test('Coupon Usage Limit هم‌زمان allocates the final use exactly once', async () => {
    const product = await seedProduct(dataSource, { stock: 2 });
    const coupon = await seedCoupon(dataSource, {
      code: 'LASTUSE',
      usageLimit: 1,
    });
    const [firstUser, secondUser] = await Promise.all([
      seedUser(dataSource),
      seedUser(dataSource),
    ]);

    const [firstInput, secondInput] = await Promise.all([
      quotedCheckoutInput(orders, product.id, { couponCode: coupon.code }),
      quotedCheckoutInput(orders, product.id, { couponCode: coupon.code }),
    ]);
    const outcomes = await Promise.allSettled([
      orders.checkout(
        firstUser.id,
        firstInput,
      ),
      orders.checkout(
        secondUser.id,
        secondInput,
      ),
    ]);

    expect(outcomes.filter((outcome) => outcome.status === 'fulfilled')).toHaveLength(1);
    const rejected = outcomes.find(
      (outcome): outcome is PromiseRejectedResult =>
        outcome.status === 'rejected',
    );
    expect(exceptionCode(rejected?.reason)).toBe('INVALID_COUPON');
    expect(
      await dataSource.getRepository(CouponReservation).count(),
    ).toBe(1);
  });
});
