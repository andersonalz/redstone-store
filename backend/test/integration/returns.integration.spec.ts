import type { INestApplication } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { OrderStatus } from '../../src/common/enums/order-status.enum';
import { OrderPaymentStatus } from '../../src/common/enums/payment-status.enum';
import { ReturnStatus } from '../../src/common/enums/return-status.enum';
import {
  Order,
  Product,
  ReturnRequest,
  UserRole,
} from '../../src/entities/entities';
import { ReturnManagementService } from '../../src/returns/return-management.service';
import {
  exceptionCode,
  seedOrder,
  seedOrderItem,
  seedProduct,
  seedUser,
} from '../fixtures/core.fixture';
import { createIntegrationApplication } from '../helpers/application';
import { resetIntegrationDatabase } from '../helpers/database';

describe('P0 Return and Refund with PostgreSQL transactions', () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let returns: ReturnManagementService;

  beforeAll(async () => {
    app = await createIntegrationApplication();
    dataSource = app.get(DataSource);
    returns = app.get(ReturnManagementService);
  });

  beforeEach(async () => {
    await resetIntegrationDatabase(dataSource);
  });

  afterAll(async () => {
    await app.close();
  });

  test('Return State Machine persists failure, retry and refund lifecycle', async () => {
    const context = await deliveredOrder();
    const submitted = await submit(context);

    await transition(submitted.id, ReturnStatus.APPROVED, context.userId);
    await transition(submitted.id, ReturnStatus.RECEIVED, context.userId);
    await transition(
      submitted.id,
      ReturnStatus.REFUND_PENDING,
      context.userId,
      { refundAmountRial: '1500000' },
    );
    await transition(
      submitted.id,
      ReturnStatus.REFUND_FAILED,
      context.userId,
      { refundError: 'Bank timeout' },
    );
    await transition(
      submitted.id,
      ReturnStatus.REFUND_PENDING,
      context.userId,
    );
    const refunded = await transition(
      submitted.id,
      ReturnStatus.REFUNDED,
      context.userId,
      { refundReference: 'REFUND-INT-001' },
    );

    expect(refunded.status).toBe(ReturnStatus.REFUNDED);
    expect(refunded.refundReference).toBe('REFUND-INT-001');
    expect(refunded.refundAmountRial).toBe('1500000');
    expect(refunded.refundRequestedAt).not.toBeNull();
    expect(refunded.refundedAt).not.toBeNull();
    expect(refunded.refundFailedAt).not.toBeNull();
    const order = await dataSource.getRepository(Order).findOneByOrFail({
      id: context.orderId,
    });
    expect(order.status).toBe(OrderStatus.REFUNDED);
    expect(order.paymentStatus).toBe(OrderPaymentStatus.REFUNDED);
  });

  test('An invalid Return transition is rejected without mutation', async () => {
    const context = await deliveredOrder();
    const submitted = await submit(context);

    let error: unknown;
    try {
      await transition(
        submitted.id,
        ReturnStatus.RECEIVED,
        context.userId,
      );
    } catch (caught) {
      error = caught;
    }

    expect(exceptionCode(error)).toBe('INVALID_RETURN_TRANSITION');
    expect(
      (await dataSource.getRepository(ReturnRequest).findOneByOrFail({
        id: submitted.id,
      })).status,
    ).toBe(ReturnStatus.SUBMITTED);
  });

  test('Refund Reference اجباری prevents a refunded state without a reference', async () => {
    const context = await deliveredOrder();
    const submitted = await submit(context);
    await transition(submitted.id, ReturnStatus.APPROVED, context.userId);
    await transition(submitted.id, ReturnStatus.RECEIVED, context.userId);
    await transition(
      submitted.id,
      ReturnStatus.REFUND_PENDING,
      context.userId,
    );

    let error: unknown;
    try {
      await transition(
        submitted.id,
        ReturnStatus.REFUNDED,
        context.userId,
      );
    } catch (caught) {
      error = caught;
    }

    expect(exceptionCode(error)).toBe('REFUND_REFERENCE_REQUIRED');
    expect(
      (await dataSource.getRepository(ReturnRequest).findOneByOrFail({
        id: submitted.id,
      })).status,
    ).toBe(ReturnStatus.REFUND_PENDING);
  });

  test('Restore Inventory Idempotent under concurrent received transitions', async () => {
    const context = await deliveredOrder();
    const submitted = await submit(context);
    await transition(submitted.id, ReturnStatus.APPROVED, context.userId);

    const outcomes = await Promise.allSettled([
      transition(submitted.id, ReturnStatus.RECEIVED, context.userId),
      transition(submitted.id, ReturnStatus.RECEIVED, context.userId),
    ]);

    expect(outcomes.filter((outcome) => outcome.status === 'fulfilled')).toHaveLength(1);
    const rejected = outcomes.find(
      (outcome): outcome is PromiseRejectedResult =>
        outcome.status === 'rejected',
    );
    expect(exceptionCode(rejected?.reason)).toBe(
      'INVALID_RETURN_TRANSITION',
    );
    const product = await dataSource.getRepository(Product).findOneByOrFail({
      id: context.productId,
    });
    expect(product.stock).toBe(10);
    const request = await dataSource
      .getRepository(ReturnRequest)
      .findOneByOrFail({ id: submitted.id });
    expect(request.inventoryRestoredAt).not.toBeNull();
    const rows = (await dataSource.query(
      `SELECT COUNT(*)::integer AS count
       FROM audit_logs
       WHERE action = 'inventory.return_restored'
         AND details->>'returnId' = $1`,
      [submitted.id],
    )) as Array<{ count: number }>;
    expect(rows[0].count).toBe(1);
  });

  async function deliveredOrder(): Promise<{
    userId: string;
    orderId: string;
    orderNumber: string;
    productId: number;
  }> {
    const user = await seedUser(dataSource, { role: UserRole.ADMIN });
    const product = await seedProduct(dataSource, { stock: 8 });
    const order = await seedOrder(dataSource, user, {
      status: OrderStatus.DELIVERED,
      paymentStatus: OrderPaymentStatus.PAID,
    });
    await seedOrderItem(dataSource, order, product, 2);
    return {
      userId: user.id,
      orderId: order.id,
      orderNumber: order.orderNumber,
      productId: product.id,
    };
  }

  function submit(context: {
    userId: string;
    orderNumber: string;
  }) {
    return returns.submit(
      context.userId,
      context.orderNumber,
      { kind: 'return', reason: 'Integration return request' },
      { requestId: 'return-submit' },
    );
  }

  function transition(
    id: string,
    status: ReturnStatus,
    actorUserId: string,
    overrides: {
      refundReference?: string;
      refundAmountRial?: string;
      refundError?: string;
    } = {},
  ) {
    return returns.transition(
      id,
      { status, ...overrides },
      actorUserId,
      { requestId: `return-${status}` },
    );
  }
});
