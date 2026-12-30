import 'reflect-metadata';
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { ConflictException, NotFoundException } from '@nestjs/common';
import type { DataSource, EntityManager, Repository } from 'typeorm';
import {
  AuditLog,
  Coupon,
  CouponReservation,
  CheckoutIdempotencyRecord,
  CheckoutQuoteRecord,
  InventoryMovement,
  InventoryReservation,
  InventoryReservationLine,
  Order,
  OrderItem,
  PaymentTransaction,
  Product,
  SiteSetting,
} from '../src/entities/entities';
import { InventoryReservationService } from '../src/orders/inventory-reservation.service';
import { CouponReservationService } from '../src/orders/coupon-reservation.service';
import { OrdersService } from '../src/orders/orders.service';
import { OrderStatus } from '../src/common/enums/order-status.enum';
import { OrderPaymentStatus } from '../src/common/enums/payment-status.enum';
import { InventoryReservationStatus } from '../src/common/enums/inventory-reservation-status.enum';
import { CouponReservationStatus } from '../src/common/enums/coupon-reservation-status.enum';
import { PaymentAttemptStatus } from '../src/common/enums/payment-attempt-status.enum';
import type { ReturnManagementService } from '../src/returns/return-management.service';

interface MemoryState {
  products: Product[];
  coupons: Coupon[];
  couponReservations: CouponReservation[];
  orders: Order[];
  items: OrderItem[];
  audits: AuditLog[];
  idempotencyRecords: CheckoutIdempotencyRecord[];
  quotes: CheckoutQuoteRecord[];
  inventoryReservations: InventoryReservation[];
  inventoryReservationLines: InventoryReservationLine[];
  inventoryMovements: InventoryMovement[];
}

const checkoutInput = (idempotencyKey: string, quantities = [1]) => ({
  acceptedQuoteId: '00000000-0000-4000-8000-000000000000',
  acceptedQuoteHash: '0'.repeat(64),
  items: quantities.map((quantity) => ({ productId: 1, quantity })),
  shippingMethod: 'post' as const,
  paymentProvider: 'sep' as const,
  recipient: {
    firstName: 'پویا',
    lastName: 'فر',
    phone: '09121234567',
  },
  address: {
    province: 'تهران',
    city: 'تهران',
    address: 'خیابان اصلی، پلاک ۱۰',
    postalCode: '1234567890',
  },
  idempotencyKey,
});

class MemoryCheckoutDatabase {
  state: MemoryState;
  failAudit = false;
  private queue: Promise<void> = Promise.resolve();

  constructor(stock: number) {
    this.state = {
      products: [{
        id: 1,
        slug: 'test',
        sku: 'SKU-1',
        title: 'محصول تست',
        priceToman: 100_000,
        stock,
        reservedStock: 0,
        published: true,
        updatedAt: new Date(),
      } as Product],
      coupons: [{
        code: 'SAVE10',
        title: 'ده درصد',
        kind: 'percent',
        value: 10,
        minOrderToman: 0,
        maxDiscountToman: null,
        usageLimit: 1,
        usageCount: 0,
        active: true,
        updatedAt: new Date(),
      } as Coupon],
      couponReservations: [],
      orders: [],
      items: [],
      audits: [],
      idempotencyRecords: [],
      quotes: [],
      inventoryReservations: [],
      inventoryReservationLines: [],
      inventoryMovements: [],
    };
  }

  readonly dataSource = {
    transaction: <T>(work: (manager: EntityManager) => Promise<T>): Promise<T> => {
      let resolveResult!: (value: T) => void;
      let rejectResult!: (reason: unknown) => void;
      const result = new Promise<T>((resolve, reject) => {
        resolveResult = resolve;
        rejectResult = reject;
      });
      this.queue = this.queue.then(async () => {
        const local = structuredClone(this.state);
        try {
          const value = await work(this.manager(local));
          this.state = local;
          resolveResult(value);
        } catch (error) {
          rejectResult(error);
        }
      });
      return result;
    },
  } as unknown as DataSource;

  readonly orderRepository = {
    findOneBy: async (where: Partial<Order>) =>
      this.state.orders.find((order) =>
        Object.entries(where).every(([key, value]) => order[key as keyof Order] === value),
      ) ?? null,
  } as unknown as Repository<Order>;

  private manager(state: MemoryState): EntityManager {
    const repositories = new Map<unknown, unknown>([
      [Product, {
        createQueryBuilder: () => {
          let ids: number[] = [];
          return {
            where(_sql: string, params: { productIds: number[] }) {
              ids = params.productIds;
              return this;
            },
            andWhere() { return this; },
            orderBy() { return this; },
            setLock() { return this; },
            async getMany() {
              return state.products
                .filter((product) => ids.includes(product.id) && product.published)
                .sort((a, b) => a.id - b.id);
            },
          };
        },
        save: async (value: Product | Product[]) => value,
      }],
      [SiteSetting, {
        find: async () => [],
      }],
      [Coupon, {
        createQueryBuilder: () => {
          let code = '';
          return {
            where(_sql: string, params: { code: string }) {
              code = params.code;
              return this;
            },
            andWhere() { return this; },
            setLock() { return this; },
            async getOne() {
              return state.coupons.find((coupon) => coupon.code === code && coupon.active) ?? null;
            },
          };
        },
        findOne: async ({ where }: { where: { code: string } }) =>
          state.coupons.find((coupon) => coupon.code === where.code) ?? null,
        save: async (coupon: Coupon) => coupon,
      }],
      [CouponReservation, {
        countBy: async (where: Partial<CouponReservation>) =>
          state.couponReservations.filter((reservation) =>
            Object.entries(where).every(
              ([key, value]) => reservation[key as keyof CouponReservation] === value,
            ),
          ).length,
        create: (value: Partial<CouponReservation>) => value as CouponReservation,
        save: async (reservation: CouponReservation) => {
          if (!state.couponReservations.includes(reservation)) {
            reservation.id = `coupon-reservation-${state.couponReservations.length + 1}`;
            reservation.createdAt = new Date();
            state.couponReservations.push(reservation);
          }
          return reservation;
        },
      }],
      [CheckoutIdempotencyRecord, {
        findOneBy: async (where: Partial<CheckoutIdempotencyRecord>) =>
          state.idempotencyRecords.find((record) =>
            Object.entries(where).every(
              ([key, value]) =>
                record[key as keyof CheckoutIdempotencyRecord] === value,
            ),
          ) ?? null,
        create: (value: Partial<CheckoutIdempotencyRecord>) =>
          value as CheckoutIdempotencyRecord,
        save: async (record: CheckoutIdempotencyRecord) => {
          if (!state.idempotencyRecords.includes(record)) {
            record.id = `idempotency-${state.idempotencyRecords.length + 1}`;
            record.createdAt = new Date();
            record.updatedAt = new Date();
            state.idempotencyRecords.push(record);
          }
          return record;
        },
      }],
      [CheckoutQuoteRecord, {
        findOne: async ({ where }: { where: { id: string } }) =>
          state.quotes.find((quote) => quote.id === where.id) ?? null,
        create: (value: Partial<CheckoutQuoteRecord>) =>
          value as CheckoutQuoteRecord,
        save: async (quote: CheckoutQuoteRecord) => {
          if (!state.quotes.includes(quote)) {
            quote.createdAt = new Date();
            state.quotes.push(quote);
          }
          return quote;
        },
        remove: async (quote: CheckoutQuoteRecord) => {
          state.quotes = state.quotes.filter((candidate) => candidate !== quote);
          return quote;
        },
      }],
      [InventoryReservation, {
        create: (value: Partial<InventoryReservation>) =>
          value as InventoryReservation,
        save: async (reservation: InventoryReservation) => {
          if (!state.inventoryReservations.includes(reservation)) {
            reservation.id = `inventory-reservation-${state.inventoryReservations.length + 1}`;
            reservation.createdAt = new Date();
            state.inventoryReservations.push(reservation);
          }
          return reservation;
        },
      }],
      [InventoryReservationLine, {
        create: (value: Partial<InventoryReservationLine>) =>
          value as InventoryReservationLine,
        save: async (lines: InventoryReservationLine[]) => {
          for (const line of lines) {
            if (!state.inventoryReservationLines.includes(line)) {
              line.id = `inventory-line-${state.inventoryReservationLines.length + 1}`;
              line.createdAt = new Date();
              state.inventoryReservationLines.push(line);
            }
          }
          return lines;
        },
      }],
      [InventoryMovement, {
        create: (value: Partial<InventoryMovement>) =>
          value as InventoryMovement,
        save: async (movements: InventoryMovement[]) => {
          for (const movement of movements) {
            movement.id = String(state.inventoryMovements.length + 1);
            movement.createdAt = new Date();
            state.inventoryMovements.push(movement);
          }
          return movements;
        },
      }],
      [Order, {
        findOneBy: async (where: Partial<Order>) =>
          state.orders.find((order) =>
            Object.entries(where).every(([key, value]) => order[key as keyof Order] === value),
          ) ?? null,
        create: (value: Partial<Order>) => value as Order,
        save: async (order: Order) => {
          if (!order.id) {
            order.id = `order-${state.orders.length + 1}`;
            order.createdAt = new Date();
            order.updatedAt = new Date();
            state.orders.push(order);
          }
          return order;
        },
      }],
      [OrderItem, {
        create: (value: Partial<OrderItem>) => value as OrderItem,
        save: async (items: OrderItem[]) => {
          for (const item of items) {
            item.id = state.items.length + 1;
            state.items.push(item);
          }
          return items;
        },
      }],
      [AuditLog, {
        create: (value: Partial<AuditLog>) => value as AuditLog,
        save: async (audit: AuditLog) => {
          if (this.failAudit) {
            throw new Error('simulated audit failure');
          }
          state.audits.push(audit);
          return audit;
        },
      }],
    ]);
    return {
      getRepository: (entity: unknown) => repositories.get(entity),
    } as unknown as EntityManager;
  }
}

const makeCheckoutService = (database: MemoryCheckoutDatabase) => {
  const service = new OrdersService(
    database.dataSource,
    new InventoryReservationService(),
    new CouponReservationService(),
    database.orderRepository,
    {} as Repository<PaymentTransaction>,
    {} as ReturnManagementService,
  );
  const quotes = new Map<string, Promise<{ quoteId: string; quoteHash: string }>>();
  return {
    checkout: async (
      userId: string,
      input: ReturnType<typeof checkoutInput> & { couponCode?: string },
    ) => {
      let pendingQuote = quotes.get(input.idempotencyKey);
      if (!pendingQuote) {
        pendingQuote = service.quote({
          items: input.items,
          shippingMethod: input.shippingMethod,
          ...(input.couponCode ? { couponCode: input.couponCode } : {}),
        });
        quotes.set(input.idempotencyKey, pendingQuote);
      }
      const quote = await pendingQuote;
      return service.checkout(userId, {
        ...input,
        acceptedQuoteId: quote.quoteId,
        acceptedQuoteHash: quote.quoteHash,
      });
    },
  };
};

test('duplicate checkout lines are aggregated before stock validation', async () => {
  const database = new MemoryCheckoutDatabase(1);
  const service = makeCheckoutService(database);
  await assert.rejects(
    service.checkout('user-1', checkoutInput('11111111-1111-4111-8111-111111111111', [1, 1])),
    (error: unknown) =>
      error instanceof ConflictException &&
      (error.getResponse() as { code?: string }).code === 'INSUFFICIENT_STOCK',
  );
  assert.equal(database.state.orders.length, 0);
  assert.equal(database.state.products[0].reservedStock, 0);
});

test('concurrent checkouts cannot reserve more than available stock', async () => {
  const database = new MemoryCheckoutDatabase(1);
  const service = makeCheckoutService(database);
  const results = await Promise.allSettled([
    service.checkout('user-1', checkoutInput('22222222-2222-4222-8222-222222222222')),
    service.checkout('user-2', checkoutInput('33333333-3333-4333-8333-333333333333')),
  ]);
  assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
  assert.equal(results.filter((result) => result.status === 'rejected').length, 1);
  assert.equal(database.state.orders.length, 1);
  assert.equal(database.state.products[0].reservedStock, 1);
});

test('the same idempotency key creates one order and returns it twice', async () => {
  const database = new MemoryCheckoutDatabase(2);
  const service = makeCheckoutService(database);
  const input = checkoutInput('44444444-4444-4444-8444-444444444444');
  const [first, second] = await Promise.all([
    service.checkout('user-1', input),
    service.checkout('user-1', input),
  ]);
  assert.equal(first.orderNumber, second.orderNumber);
  assert.equal(database.state.orders.length, 1);
  assert.equal(database.state.products[0].reservedStock, 1);
});

test('a failed checkout rolls back order items and inventory reservation', async () => {
  const database = new MemoryCheckoutDatabase(1);
  database.failAudit = true;
  const service = makeCheckoutService(database);
  const input = {
    ...checkoutInput('55555555-5555-4555-8555-555555555555'),
    couponCode: 'SAVE10',
  };
  await assert.rejects(
    service.checkout('user-1', input),
    /simulated audit failure/,
  );
  assert.equal(database.state.orders.length, 0);
  assert.equal(database.state.items.length, 0);
  assert.equal(database.state.products[0].reservedStock, 0);
  assert.equal(database.state.couponReservations.length, 0);
  assert.equal(database.state.coupons[0].usageCount, 0);
});

test('checkout reserves a coupon without consuming it', async () => {
  const database = new MemoryCheckoutDatabase(1);
  const service = makeCheckoutService(database);
  await service.checkout('user-1', {
    ...checkoutInput('66666666-6666-4666-8666-666666666666'),
    couponCode: 'SAVE10',
  });
  assert.equal(database.state.couponReservations.length, 1);
  assert.equal(
    database.state.couponReservations[0].status,
    CouponReservationStatus.RESERVED,
  );
  assert.equal(database.state.coupons[0].usageCount, 0);
});

test('order lookup is scoped to the authenticated user', async () => {
  const orders = {
    findOne: async ({ where }: { where: { userId: string; orderNumber: string } }) =>
      where.userId === 'owner' && where.orderNumber === 'ARV-1'
        ? ({
            id: 'order-1',
            orderNumber: 'ARV-1',
            userId: 'owner',
            status: OrderStatus.PENDING_PAYMENT,
            paymentStatus: OrderPaymentStatus.PENDING,
            totalToman: '100000',
            subtotalToman: '100000',
            shippingToman: '0',
            discountToman: '0',
            trackingCode: null,
            createdAt: new Date(),
            items: [],
            inventoryReservationStatus: InventoryReservationStatus.RESERVED,
          } as unknown as Order)
        : null,
  } as unknown as Repository<Order>;
  const payments = {
    findOne: async () => null,
  } as unknown as Repository<PaymentTransaction>;
  const service = new OrdersService(
    {} as DataSource,
    new InventoryReservationService(),
    new CouponReservationService(),
    orders,
    payments,
    {} as ReturnManagementService,
  );
  await assert.rejects(service.getOrder('another-user', 'ARV-1'), NotFoundException);
});

test('an order with several payment attempts is returned once with the latest attempt', async () => {
  const order = {
    id: 'order-1',
    orderNumber: 'ARV-1',
    userId: 'owner',
    status: OrderStatus.PENDING_PAYMENT,
    paymentStatus: OrderPaymentStatus.PENDING,
    totalToman: '100000',
    createdAt: new Date('2026-07-30T10:00:00Z'),
  } as unknown as Order;
  const attempts = [
    {
      id: 'attempt-3',
      orderId: order.id,
      attemptNumber: 3,
      provider: 'sep',
      status: PaymentAttemptStatus.SUCCEEDED,
      referenceNumber: 'REF-3',
      createdAt: new Date('2026-07-30T10:03:00Z'),
    },
    {
      id: 'attempt-2',
      orderId: order.id,
      attemptNumber: 2,
      provider: 'sep',
      status: PaymentAttemptStatus.FAILED,
      referenceNumber: null,
      createdAt: new Date('2026-07-30T10:02:00Z'),
    },
  ] as PaymentTransaction[];
  const orders = {
    find: async () => [order],
  } as unknown as Repository<Order>;
  const queryBuilder = {
    distinctOn() { return this; },
    where() { return this; },
    orderBy() { return this; },
    addOrderBy() { return this; },
    async getMany() { return attempts; },
  };
  const payments = {
    createQueryBuilder: () => queryBuilder,
  } as unknown as Repository<PaymentTransaction>;
  const service = new OrdersService(
    {} as DataSource,
    new InventoryReservationService(),
    new CouponReservationService(),
    orders,
    payments,
    {} as ReturnManagementService,
  );

  const result = await service.listOrders('owner');
  assert.equal(result.length, 1);
  assert.equal(result[0].latestPayment?.attemptNumber, 3);
  assert.equal(result[0].latestPayment?.referenceNumber, 'REF-3');
});

test('coupon consumption increments usageCount exactly once', async () => {
  const reservation = {
    orderId: 'order-1',
    couponId: 'SAVE10',
    status: CouponReservationStatus.RESERVED,
    consumedAt: null,
  } as CouponReservation;
  const coupon = { code: 'SAVE10', usageCount: 0 } as Coupon;
  const reservationRepository = {
    findOne: async () => reservation,
    save: async (value: CouponReservation) => value,
  };
  const couponRepository = {
    findOne: async () => coupon,
    save: async (value: Coupon) => value,
  };
  const manager = {
    getRepository: (entity: unknown) =>
      entity === CouponReservation ? reservationRepository : couponRepository,
  } as unknown as EntityManager;
  const service = new CouponReservationService();

  assert.equal(await service.consume(manager, 'order-1'), true);
  assert.equal(await service.consume(manager, 'order-1'), false);
  assert.equal(coupon.usageCount, 1);
  assert.equal(reservation.status, CouponReservationStatus.CONSUMED);
});
