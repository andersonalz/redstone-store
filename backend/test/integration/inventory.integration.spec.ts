import type { INestApplication } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { AdminService } from '../../src/admin/admin.service';
import { CouponReservationStatus } from '../../src/common/enums/coupon-reservation-status.enum';
import { InventoryReservationStatus } from '../../src/common/enums/inventory-reservation-status.enum';
import { OrderStatus } from '../../src/common/enums/order-status.enum';
import {
  CouponReservation,
  Order,
  OrderItem,
  Product,
} from '../../src/entities/entities';
import { OrderLifecycleService } from '../../src/orders/order-lifecycle.service';
import { OrdersService } from '../../src/orders/orders.service';
import { ProductsService } from '../../src/products/products.service';
import {
  quotedCheckoutInput,
  seedCoupon,
  seedProduct,
  seedUser,
} from '../fixtures/core.fixture';
import { createIntegrationApplication } from '../helpers/application';
import { resetIntegrationDatabase } from '../helpers/database';

describe('P0 Inventory lifecycle with PostgreSQL', () => {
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

  beforeEach(async () => {
    await resetIntegrationDatabase(dataSource);
  });

  afterAll(async () => {
    await app.close();
  });

  test('Commit در Success decrements stock and consumes reserved inventory once', async () => {
    const context = await reservedOrder(2);

    await dataSource.transaction((manager) =>
      lifecycle.markPaid(manager, context.order.id),
    );

    const order = await reloadOrder(context.order.id);
    const product = await reloadProduct(context.product.id);
    expect(order.inventoryReservationStatus).toBe(
      InventoryReservationStatus.COMMITTED,
    );
    expect(order.status).toBe(OrderStatus.PAID);
    expect(product).toMatchObject({ stock: 3, reservedStock: 0 });
  });

  test('selected color controls order pricing, reservations and the stock deducted on payment', async () => {
    const user = await seedUser(dataSource);
    const images = ['/products/base.webp', '/products/white.webp'];
    const product = await seedProduct(dataSource, { stock: 20, images });
    const colors = [
      { name: 'سفید', hex: '#ffffff', priceToman: 280000, stock: 5, image: images[1] },
      { name: 'مشکی', hex: '#000000', priceToman: 320000, stock: 3 },
    ];
    const admin = app.get(AdminService);
    const updated = await admin.updateProduct(product.id, { colors }, user.id, { requestId: 'color-stock-test' });
    const [white, black] = updated.colors!;
    const whiteId = white.productId!;
    const blackId = black.productId!;
    const products = app.get(ProductsService);
    const catalog = await products.bySlug(product.slug);
    expect(catalog.availableStock).toBe(8);
    expect(catalog.colors?.[0]?.image).toBe(images[1]);
    expect((await products.list()).map(({ id }) => id)).toEqual([product.id]);
    expect(await products.list({ ids: [whiteId, blackId] })).toMatchObject([
      { slug: product.slug, priceToman: 280000, images: [images[1], images[0]] },
      { slug: product.slug, priceToman: 320000, images },
    ]);
    await expect(quotedCheckoutInput(orders, product.id)).rejects.toMatchObject({
      response: { code: 'PRODUCT_NOT_AVAILABLE' },
    });

    const result = await orders.checkout(user.id, await quotedCheckoutInput(orders, whiteId, {
      items: [{ productId: whiteId, quantity: 2 }],
    }));
    expect(await dataSource.getRepository(OrderItem).findOneByOrFail({ orderId: result.orderId })).toMatchObject({
      productId: whiteId,
      title: `${product.title} – سفید`,
      unitPriceToman: '280000',
      lineTotalToman: '560000',
    });
    expect(await reloadProduct(whiteId)).toMatchObject({ stock: 5, reservedStock: 2 });
    expect(await reloadProduct(blackId)).toMatchObject({ stock: 3, reservedStock: 0 });

    await dataSource.transaction((manager) => lifecycle.markPaid(manager, result.orderId));
    expect(await reloadProduct(whiteId)).toMatchObject({ stock: 3, reservedStock: 0 });
    expect(await reloadProduct(blackId)).toMatchObject({ stock: 3, reservedStock: 0 });
    expect(await reloadProduct(product.id)).toMatchObject({ stock: 20, reservedStock: 0 });
    expect((await admin.getProduct(product.id)).colors).toMatchObject([
      { productId: whiteId, stock: 3 },
      { productId: blackId, stock: 3 },
    ]);
    await admin.updateProduct(product.id, { images: [images[0]] }, user.id, { requestId: 'color-image-removal-test' });
    expect((await products.bySlug(product.slug)).colors?.[0]?.image).toBeUndefined();
    expect((await products.list({ ids: [whiteId] }))[0].images).toEqual([images[0]]);
  });

  test('Release در Expiry frees inventory and coupon reservations', async () => {
    const coupon = await seedCoupon(dataSource, { code: 'EXPIRES' });
    const context = await reservedOrder(1, coupon.code);
    const expiredAt = new Date(Date.now() - 1_000);
    await dataSource.getRepository(Order).update(context.order.id, {
      reservationExpiresAt: expiredAt,
    });

    await lifecycle.expire(context.order.id, new Date());

    const order = await reloadOrder(context.order.id);
    expect(order.status).toBe(OrderStatus.EXPIRED);
    expect(order.inventoryReservationStatus).toBe(
      InventoryReservationStatus.RELEASED,
    );
    expect(await reloadProduct(context.product.id)).toMatchObject({
      stock: 5,
      reservedStock: 0,
    });
    const couponReservation = await dataSource
      .getRepository(CouponReservation)
      .findOneByOrFail({ orderId: order.id });
    expect(couponReservation.status).toBe(
      CouponReservationStatus.RELEASED,
    );
  });

  test('Release در Cancel returns the reservation without changing physical stock', async () => {
    const context = await reservedOrder();

    await lifecycle.cancelPending(context.order.id);

    const order = await reloadOrder(context.order.id);
    expect(order.status).toBe(OrderStatus.CANCELED);
    expect(order.inventoryReservationStatus).toBe(
      InventoryReservationStatus.RELEASED,
    );
    expect(await reloadProduct(context.product.id)).toMatchObject({
      stock: 5,
      reservedStock: 0,
    });
  });

  test('عدم Commit مجدد در Replay keeps stock unchanged', async () => {
    const context = await reservedOrder(2);

    await dataSource.transaction((manager) =>
      lifecycle.markPaid(manager, context.order.id),
    );
    const afterFirst = await reloadProduct(context.product.id);
    await dataSource.transaction((manager) =>
      lifecycle.markPaid(manager, context.order.id),
    );
    const afterReplay = await reloadProduct(context.product.id);

    expect(afterReplay.stock).toBe(afterFirst.stock);
    expect(afterReplay.reservedStock).toBe(afterFirst.reservedStock);
  });

  test('عدم Release مجدد keeps stock and reservation timestamps unchanged', async () => {
    const context = await reservedOrder();

    await lifecycle.cancelPending(context.order.id);
    const firstOrder = await reloadOrder(context.order.id);
    const firstProduct = await reloadProduct(context.product.id);
    await lifecycle.cancelPending(context.order.id);
    const replayedOrder = await reloadOrder(context.order.id);
    const replayedProduct = await reloadProduct(context.product.id);

    expect(replayedProduct.stock).toBe(firstProduct.stock);
    expect(replayedProduct.reservedStock).toBe(firstProduct.reservedStock);
    expect(replayedOrder.reservationReleasedAt?.toISOString()).toBe(
      firstOrder.reservationReleasedAt?.toISOString(),
    );
  });

  async function reservedOrder(quantity = 1, couponCode?: string) {
    const user = await seedUser(dataSource);
    const product = await seedProduct(dataSource, { stock: 5 });
    const result = await orders.checkout(
      user.id,
      await quotedCheckoutInput(orders, product.id, {
        items: [{ productId: product.id, quantity }],
        couponCode,
      }),
    );
    return {
      product,
      order: await reloadOrder(result.orderId),
    };
  }

  function reloadOrder(id: string): Promise<Order> {
    return dataSource.getRepository(Order).findOneByOrFail({ id });
  }

  function reloadProduct(id: number): Promise<Product> {
    return dataSource.getRepository(Product).findOneByOrFail({ id });
  }
});
