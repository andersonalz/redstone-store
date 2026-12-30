import type { INestApplication } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { AdminOverviewService } from '../../src/admin/admin-overview.service';
import { OrderAdminLifecycleService } from '../../src/admin/order-admin-lifecycle.service';
import { OrderStatus } from '../../src/common/enums/order-status.enum';
import { ReturnStatus } from '../../src/common/enums/return-status.enum';
import {
  Order,
  ReturnRequest,
  UserRole,
} from '../../src/entities/entities';
import {
  exceptionCode,
  seedOrder,
  seedPaymentAttempt,
  seedProduct,
  seedUser,
} from '../fixtures/core.fixture';
import { createIntegrationApplication } from '../helpers/application';
import { resetIntegrationDatabase } from '../helpers/database';

describe('P0 Admin state machine and aggregates with PostgreSQL', () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let lifecycle: OrderAdminLifecycleService;
  let overview: AdminOverviewService;

  beforeAll(async () => {
    app = await createIntegrationApplication();
    dataSource = app.get(DataSource);
    lifecycle = app.get(OrderAdminLifecycleService);
    overview = app.get(AdminOverviewService);
  });

  beforeEach(async () => {
    await resetIntegrationDatabase(dataSource);
  });

  afterAll(async () => {
    await app.close();
  });

  test('Transition معتبر persists paid → processing with an audit event', async () => {
    const admin = await seedUser(dataSource, { role: UserRole.ADMIN });
    const order = await seedOrder(dataSource, admin, {
      status: OrderStatus.PAID,
    });

    const result = await lifecycle.transition(
      order.id,
      { status: OrderStatus.PROCESSING },
      admin.id,
      { requestId: 'admin-valid-transition' },
    );

    expect(result).toMatchObject({
      oldStatus: OrderStatus.PAID,
      newStatus: OrderStatus.PROCESSING,
    });
    const audits = (await dataSource.query(
      `SELECT action, details FROM audit_logs
       WHERE entity_id = $1 AND action = 'order.status_changed'`,
      [order.id],
    )) as Array<{ action: string; details: Record<string, unknown> }>;
    expect(audits).toHaveLength(1);
    expect(audits[0].details).toMatchObject({
      oldStatus: OrderStatus.PAID,
      newStatus: OrderStatus.PROCESSING,
      requestId: 'admin-valid-transition',
    });
  });

  test('Transition نامعتبر is rejected without changing the order', async () => {
    const admin = await seedUser(dataSource, { role: UserRole.ADMIN });
    const order = await seedOrder(dataSource, admin);

    let error: unknown;
    try {
      await lifecycle.transition(
        order.id,
        { status: OrderStatus.PROCESSING },
        admin.id,
        { requestId: 'admin-invalid-transition' },
      );
    } catch (caught) {
      error = caught;
    }

    expect(exceptionCode(error)).toBe('INVALID_ORDER_TRANSITION');
    expect(
      (await dataSource.getRepository(Order).findOneByOrFail({
        id: order.id,
      })).status,
    ).toBe(OrderStatus.PENDING_PAYMENT);
  });

  test('Shipped بدون Tracking is rejected atomically', async () => {
    const admin = await seedUser(dataSource, { role: UserRole.ADMIN });
    const order = await seedOrder(dataSource, admin, {
      status: OrderStatus.PROCESSING,
    });

    let error: unknown;
    try {
      await lifecycle.transition(
        order.id,
        { status: OrderStatus.SHIPPED },
        admin.id,
        { requestId: 'missing-tracking' },
      );
    } catch (caught) {
      error = caught;
    }

    expect(exceptionCode(error)).toBe('SHIPPING_DETAILS_REQUIRED');
  });

  test('Dashboard Aggregate counts the full database, not the 100-row page', async () => {
    const admin = await seedUser(dataSource, { role: UserRole.ADMIN });
    const orders = [];
    for (let index = 0; index < 105; index += 1) {
      const status =
        index < 2
          ? OrderStatus.PROCESSING
          : index === 2
            ? OrderStatus.SHIPPED
            : index < 5
              ? OrderStatus.PAID
              : OrderStatus.PENDING_PAYMENT;
      orders.push(
        await seedOrder(dataSource, admin, { status }),
      );
    }
    await seedPaymentAttempt(dataSource, orders[0]);
    await seedPaymentAttempt(dataSource, orders[1]);
    await seedProduct(dataSource, { stock: 3, reservedStock: 0 });
    await seedProduct(dataSource, { stock: 20, reservedStock: 0 });
    const returnRepository = dataSource.getRepository(ReturnRequest);
    await returnRepository.save(
      returnRepository.create({
        orderId: orders[2].id,
        userId: admin.id,
        kind: 'return',
        reason: 'Integration return',
        status: ReturnStatus.SUBMITTED,
        adminNote: null,
        refundReference: null,
        refundAmountRial: null,
        refundRequestedAt: null,
        refundedAt: null,
        refundFailedAt: null,
        refundError: null,
        inventoryRestoredAt: null,
      }),
    );

    const result = await overview.getOverview();

    expect(result.orders).toHaveLength(100);
    expect(result.metrics).toMatchObject({
      totalOrders: 105,
      paidRevenueToman: '1100000',
      pendingPaymentOrders: 100,
      processingOrders: 2,
      shippedOrders: 1,
      failedPayments: 2,
      openReturns: 1,
      lowStockProducts: 1,
    });
  });
});
