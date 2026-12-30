import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { ConfigService } from '@nestjs/config';
import { SchedulerRegistry } from '@nestjs/schedule';
import { DataSource, EntityManager, QueryRunner, Repository } from 'typeorm';
import { AuditService } from '../src/audit/audit.service';
import { InventoryReservationStatus } from '../src/common/enums/inventory-reservation-status.enum';
import { PaymentAttemptStatus } from '../src/common/enums/payment-attempt-status.enum';
import { OrderPaymentStatus } from '../src/common/enums/payment-status.enum';
import { OrderStatus } from '../src/common/enums/order-status.enum';
import {
  AuditLog,
  Order,
  PaymentTransaction,
} from '../src/entities/entities';
import { CouponReservationService } from '../src/orders/coupon-reservation.service';
import { InventoryReservationService } from '../src/orders/inventory-reservation.service';
import { OrderLifecycleService } from '../src/orders/order-lifecycle.service';
import { ReservationExpiryProcessor } from '../src/orders/reservation-expiry.processor';
import { PaymentAttemptService } from '../src/payments/payment-attempt.service';

test('expiry keeps reservations when a bank-active attempt requires resolution and audits once', async () => {
  const now = new Date('2026-07-31T08:00:00.000Z');
  const order = {
    id: 'order-expired',
    orderNumber: 'ARV-EXP-1',
    userId: 'user-1',
    status: OrderStatus.PENDING_PAYMENT,
    paymentStatus: OrderPaymentStatus.PENDING,
    inventoryReservationStatus: InventoryReservationStatus.RESERVED,
    reservationExpiresAt: new Date('2026-07-31T07:59:00.000Z'),
    expiredAt: null,
  } as Order;
  const openAttempt = {
    id: 'attempt-open',
    orderId: order.id,
    attemptNumber: 1,
    provider: 'sep',
    status: PaymentAttemptStatus.VERIFYING,
    errorCode: null,
    errorMessage: null,
    failedAt: null,
  } as PaymentTransaction;
  const finalAttempt = {
    id: 'attempt-final',
    orderId: order.id,
    attemptNumber: 0,
    provider: 'sep',
    status: PaymentAttemptStatus.FAILED,
    errorCode: 'SEP_FAILED',
    errorMessage: 'already final',
    failedAt: new Date('2026-07-31T07:58:00.000Z'),
  } as PaymentTransaction;

  let inventoryReleaseCount = 0;
  let couponReleaseCount = 0;
  let orderLockMode: string | undefined;
  let paymentLockMode: string | undefined;
  const auditActions: string[] = [];

  const orderRepository = {
    find: async () =>
      order.status === OrderStatus.PENDING_PAYMENT ? [{ id: order.id }] : [],
    findOne: async (options: {
      lock?: { mode?: string };
    }) => {
      orderLockMode = options.lock?.mode;
      return order;
    },
    save: async (value: Order) => value,
  } as unknown as Repository<Order>;
  const paymentRepository = {
    find: async (options: {
      lock?: { mode?: string };
    }) => {
      paymentLockMode = options.lock?.mode;
      return openAttempt.status === PaymentAttemptStatus.VERIFYING
        ? [openAttempt]
        : [];
    },
    save: async (value: PaymentTransaction[]) => value,
  } as unknown as Repository<PaymentTransaction>;
  const auditRepository = {
    findOneBy: async () =>
      auditActions.includes('order.payment_resolution_required') ? {} : null,
  } as unknown as Repository<AuditLog>;
  const manager = {
    getRepository: (entity: unknown) =>
      entity === Order
        ? orderRepository
        : entity === AuditLog
          ? auditRepository
          : paymentRepository,
  } as unknown as EntityManager;
  const dataSource = {
    getRepository: (entity: unknown) => {
      assert.equal(entity, Order);
      return orderRepository;
    },
    transaction: async <T>(
      work: (transactionManager: EntityManager) => Promise<T>,
    ) => work(manager),
  } as unknown as DataSource;
  const inventory = {
    release: async (
      _manager: EntityManager,
      target: Order,
      releasedAt: Date,
    ) => {
      inventoryReleaseCount += 1;
      target.inventoryReservationStatus =
        InventoryReservationStatus.RELEASED;
      target.reservationReleasedAt = releasedAt;
      return true;
    },
  } as unknown as InventoryReservationService;
  const coupons = {
    release: async () => {
      couponReleaseCount += 1;
      return true;
    },
  } as unknown as CouponReservationService;
  const audit = {
    record: async ({ action }: { action: string }) => {
      auditActions.push(action);
    },
  } as unknown as AuditService;
  const service = new OrderLifecycleService(
    dataSource,
    inventory,
    coupons,
    audit,
  );

  assert.equal(await service.releaseExpiredReservations(now, 100), 0);
  assert.equal(order.status, OrderStatus.PAYMENT_RESOLUTION_REQUIRED);
  assert.ok(order.paymentResolutionRequiredAt instanceof Date);
  assert.ok(order.nextPaymentResolutionAt instanceof Date);
  assert.equal(order.reservationReleaseBlockReason, 'bank_resolution_pending');
  assert.equal(order.paymentStatus, OrderPaymentStatus.PENDING);
  assert.equal(order.expiredAt, null);
  assert.equal(openAttempt.status, PaymentAttemptStatus.VERIFYING);
  assert.equal(openAttempt.errorCode, null);
  assert.equal(openAttempt.failedAt, null);
  assert.equal(finalAttempt.status, PaymentAttemptStatus.FAILED);
  assert.equal(inventoryReleaseCount, 0);
  assert.equal(couponReleaseCount, 0);
  assert.equal(orderLockMode, 'pessimistic_write');
  assert.equal(paymentLockMode, 'pessimistic_write');
  assert.deepEqual(auditActions, [
    'reservation.expiry_selected',
    'reservation.release_blocked_by_payment',
    'order.payment_resolution_required',
  ]);

  assert.equal(await service.releaseExpiredReservations(now, 100), 0);
  assert.equal(inventoryReleaseCount, 0);
  assert.equal(couponReleaseCount, 0);
  assert.equal(auditActions.length, 3);
});

test('the locked expiry check skips a reservation whose deadline moved forward', async () => {
  const now = new Date('2026-07-31T08:00:00.000Z');
  const order = {
    id: 'order-extended',
    status: OrderStatus.PENDING_PAYMENT,
    reservationExpiresAt: new Date('2026-07-31T08:05:00.000Z'),
  } as Order;
  let releaseCalls = 0;
  const orderRepository = {
    find: async () => [{ id: order.id }],
    findOne: async () => order,
  } as unknown as Repository<Order>;
  const paymentRepository = {
    find: async () => [],
  } as unknown as Repository<PaymentTransaction>;
  const manager = {
    getRepository: (entity: unknown) =>
      entity === Order ? orderRepository : paymentRepository,
  } as unknown as EntityManager;
  const dataSource = {
    getRepository: () => orderRepository,
    transaction: async <T>(
      work: (transactionManager: EntityManager) => Promise<T>,
    ) => work(manager),
  } as unknown as DataSource;
  const inventory = {
    release: async () => {
      releaseCalls += 1;
      return true;
    },
  } as unknown as InventoryReservationService;
  const service = new OrderLifecycleService(
    dataSource,
    inventory,
    { release: async () => true } as unknown as CouponReservationService,
  );

  assert.equal(await service.releaseExpiredReservations(now, 100), 0);
  assert.equal(order.status, OrderStatus.PENDING_PAYMENT);
  assert.equal(releaseCalls, 0);
});

test('processor registers the configured cron and emits a per-run released metric', async () => {
  const values: Record<string, string> = {
    RESERVATION_EXPIRY_ENABLED: 'true',
    RESERVATION_EXPIRY_CRON: '*/5 * * * *',
    RESERVATION_EXPIRY_BATCH_SIZE: '37',
  };
  const config = {
    get: (key: string) => values[key],
  } as ConfigService;
  let receivedLimit = 0;
  const lifecycle = {
    releaseExpiredReservations: async (_now: Date, limit: number) => {
      receivedLimit = limit;
      return 4;
    },
  } as unknown as OrderLifecycleService;
  const queries: string[] = [];
  let releasedRunner = false;
  const queryRunner = {
    connect: async () => undefined,
    query: async (sql: string) => {
      queries.push(sql);
      return sql.includes('try_advisory')
        ? [{ acquired: true }]
        : [{ pg_advisory_unlock: true }];
    },
    release: async () => {
      releasedRunner = true;
    },
  } as unknown as QueryRunner;
  const dataSource = {
    createQueryRunner: () => queryRunner,
  } as unknown as DataSource;
  const registry = new SchedulerRegistry();
  const processor = new ReservationExpiryProcessor(
    lifecycle,
    dataSource,
    config,
    registry,
  );

  processor.onApplicationBootstrap();
  const job = registry.getCronJob('reservation-expiry');
  assert.equal(job.cronTime.source, '*/5 * * * *');
  const metric = await processor.processExpiredReservations();
  assert.equal(receivedLimit, 37);
  assert.equal(metric.releasedCount, 4);
  assert.equal(metric.skippedConcurrentRun, false);
  assert.equal(metric.metric, 'reservation_expiry.released_per_run');
  assert.equal(queries.length, 2);
  assert.equal(releasedRunner, true);

  processor.onModuleDestroy();
  assert.equal(registry.doesExist('cron', 'reservation-expiry'), false);
});

test('a second backend instance skips the run when the advisory lock is held', async () => {
  let lifecycleCalls = 0;
  const lifecycle = {
    releaseExpiredReservations: async () => {
      lifecycleCalls += 1;
      return 1;
    },
  } as unknown as OrderLifecycleService;
  const queryRunner = {
    connect: async () => undefined,
    query: async () => [{ acquired: false }],
    release: async () => undefined,
  } as unknown as QueryRunner;
  const processor = new ReservationExpiryProcessor(
    lifecycle,
    {
      createQueryRunner: () => queryRunner,
    } as unknown as DataSource,
    {
      get: (key: string) =>
        key === 'RESERVATION_EXPIRY_BATCH_SIZE' ? '100' : undefined,
    } as ConfigService,
    new SchedulerRegistry(),
  );

  const metric = await processor.processExpiredReservations();
  assert.equal(metric.releasedCount, 0);
  assert.equal(metric.skippedConcurrentRun, true);
  assert.equal(lifecycleCalls, 0);
});

test('an expired order cannot create a retry payment attempt', async () => {
  const order = {
    id: 'order-expired',
    userId: 'user-1',
    status: OrderStatus.EXPIRED,
    paymentStatus: OrderPaymentStatus.FAILED,
    inventoryReservationStatus: InventoryReservationStatus.RELEASED,
    reservationExpiresAt: new Date('2026-07-31T07:59:00.000Z'),
  } as Order;
  const manager = {
    getRepository: (entity: unknown) => {
      if (entity === PaymentTransaction) {
        return {
          findOne: async () => null,
          createQueryBuilder: () => ({
            where() { return this; },
            orderBy() { return this; },
            setLock() { return this; },
            getMany: async () => [],
          }),
        };
      }
      assert.equal(entity, Order);
      return { findOne: async () => order };
    },
  } as unknown as EntityManager;
  const attempts = new PaymentAttemptService(
    {
      transaction: async <T>(
        work: (transactionManager: EntityManager) => Promise<T>,
      ) => work(manager),
    } as unknown as DataSource,
    { record: async () => undefined } as unknown as AuditService,
  );

  await assert.rejects(
    attempts.createAttempt(
      order.id,
      order.userId,
      'terminal-1',
      { requestId: 'retry-after-expiry' },
    ),
    (error: unknown) => {
      if (
        !error ||
        typeof error !== 'object' ||
        !('getResponse' in error)
      ) {
        return false;
      }
      const response = (
        error as { getResponse(): { code?: string } }
      ).getResponse();
      return response.code === 'ORDER_EXPIRED';
    },
  );
});
