import type { INestApplication } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { PaymentAttemptStatus } from '../../src/common/enums/payment-attempt-status.enum';
import { Order, PaymentTransaction, Product } from '../../src/entities/entities';
import { OrderLifecycleService } from '../../src/orders/order-lifecycle.service';
import { OrdersService } from '../../src/orders/orders.service';
import {
  exceptionCode,
  quotedCheckoutInput,
  seedPaymentAttempt,
  seedProduct,
  seedUser,
} from '../fixtures/core.fixture';
import { createIntegrationApplication } from '../helpers/application';
import { resetIntegrationDatabase } from '../helpers/database';

describe('Task 24.1 cancel and expiry payment boundary on PostgreSQL', () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let orders: OrdersService;
  let lifecycle: OrderLifecycleService;

  beforeAll(async () => {
    app = await createIntegrationApplication();
    dataSource = app.get(DataSource);
    orders = app.get(OrdersService);
    lifecycle = app.get(OrderLifecycleService);
  });
  beforeEach(async () => resetIntegrationDatabase(dataSource));
  afterAll(async () => app.close());

  test('initiated attempt is an active state and blocks cancel', async () => {
    const context = await pendingCheckout();
    const order = await dataSource.getRepository(Order).findOneByOrFail({
      id: context.orderId,
    });
    await seedPaymentAttempt(dataSource, order, {
      status: PaymentAttemptStatus.INITIATED,
      errorCode: null,
      errorMessage: null,
      failedAt: null,
    });

    await expect(orders.cancelForRecheckout(context.userId, context.orderId, {
      requestId: 'cancel-before-token',
    })).rejects.toMatchObject({ response: { code: 'PAYMENT_IN_PROGRESS' } });
    expect((await dataSource.getRepository(Order).findOneByOrFail({
      id: context.orderId,
    })).status).toBe('pending_payment');
    expect((await dataSource.getRepository(Product).findOneByOrFail({
      id: context.productId,
    })).reservedStock).toBe(1);
    expect((await dataSource.getRepository(PaymentTransaction).findOneByOrFail({
      orderId: context.orderId,
    })).status).toBe(PaymentAttemptStatus.INITIATED);
  });

  test('cancel after redirect returns PAYMENT_IN_PROGRESS and changes nothing', async () => {
    const context = await pendingCheckout();
    const order = await dataSource.getRepository(Order).findOneByOrFail({
      id: context.orderId,
    });
    await seedPaymentAttempt(dataSource, order, {
      status: PaymentAttemptStatus.REDIRECTED,
      gatewayToken: 'redirect-token',
      tokenReceivedAt: new Date(),
      errorCode: null,
      errorMessage: null,
      failedAt: null,
    });

    let error: unknown;
    try {
      await orders.cancelForRecheckout(context.userId, context.orderId, {
        requestId: 'cancel-after-redirect',
      });
    } catch (caught) {
      error = caught;
    }
    expect(exceptionCode(error)).toBe('PAYMENT_IN_PROGRESS');
    expect((await dataSource.getRepository(Order).findOneByOrFail({
      id: context.orderId,
    })).status).toBe('pending_payment');
  });

  test('expiry after redirect keeps order and inventory pending for Task 25 resolution', async () => {
    const context = await pendingCheckout();
    const orderRepository = dataSource.getRepository(Order);
    const order = await orderRepository.findOneByOrFail({ id: context.orderId });
    const expiredAt = new Date(Date.now() - 1_000);
    await orderRepository.update(order.id, { reservationExpiresAt: expiredAt });
    await seedPaymentAttempt(dataSource, order, {
      status: PaymentAttemptStatus.REDIRECTED,
      gatewayToken: 'late-token',
      tokenReceivedAt: new Date(),
      errorCode: null,
      errorMessage: null,
      failedAt: null,
    });

    await lifecycle.expire(order.id, new Date());
    expect((await orderRepository.findOneByOrFail({ id: order.id })).status).toBe(
      'payment_resolution_required',
    );
    expect((await dataSource.getRepository(Product).findOneByOrFail({
      id: context.productId,
    })).reservedStock).toBe(1);
  });

  async function pendingCheckout() {
    const product = await seedProduct(dataSource, { stock: 2 });
    const user = await seedUser(dataSource);
    const result = await orders.checkout(
      user.id,
      await quotedCheckoutInput(orders, product.id),
    );
    return { orderId: result.orderId, productId: product.id, userId: user.id };
  }
});
