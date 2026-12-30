import type { INestApplication } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { Product } from '../../src/entities/entities';
import { InventoryLedgerIntegrityService } from '../../src/orders/inventory-ledger-integrity.service';
import { OrdersService } from '../../src/orders/orders.service';
import {
  quotedCheckoutInput,
  seedProduct,
  seedUser,
} from '../fixtures/core.fixture';
import { createIntegrationApplication } from '../helpers/application';
import { resetIntegrationDatabase } from '../helpers/database';

describe('Task 24.1 inventory ledger integrity on PostgreSQL', () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let orders: OrdersService;
  let integrity: InventoryLedgerIntegrityService;

  beforeAll(async () => {
    app = await createIntegrationApplication();
    dataSource = app.get(DataSource);
    orders = app.get(OrdersService);
    integrity = app.get(InventoryLedgerIntegrityService);
  });

  beforeEach(async () => resetIntegrationDatabase(dataSource));
  afterAll(async () => app.close());

  test('healthy checkout reconciles Product, Order, Line and Movement exactly', async () => {
    const product = await seedProduct(dataSource, { stock: 3 });
    const user = await seedUser(dataSource);
    await orders.checkout(
      user.id,
      await quotedCheckoutInput(orders, product.id, {
        items: [{ productId: product.id, quantity: 2 }],
      }),
    );

    const report = await integrity.inspect();
    expect(report.healthy).toBe(true);
    expect(report.productsChecked).toBe(1);
    expect(report.ordersChecked).toBe(1);
    expect(report.reservationsChecked).toBe(1);
    expect(report.movementsChecked).toBe(1);
  });

  test('safe counter mismatch is repaired from reserved lines', async () => {
    const product = await seedProduct(dataSource, { stock: 3 });
    const user = await seedUser(dataSource);
    await orders.checkout(
      user.id,
      await quotedCheckoutInput(orders, product.id),
    );
    await dataSource.query(
      'UPDATE products SET reserved_stock = 0 WHERE id = $1',
      [product.id],
    );

    expect((await integrity.inspect()).issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: 'reserved_counter_mismatch' }),
      ]),
    );
    const repaired = await integrity.reconcile();
    expect(repaired.healthy).toBe(true);
    expect(repaired.repairedIssues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: 'reserved_counter_mismatch',
          repaired: true,
        }),
      ]),
    );
    expect((await dataSource.getRepository(Product).findOneByOrFail({
      id: product.id,
    })).reservedStock).toBe(1);
  });

  test('paid order with reserved inventory remains manual review and is not auto-repaired', async () => {
    const product = await seedProduct(dataSource, { stock: 3 });
    const user = await seedUser(dataSource);
    const checkout = await orders.checkout(
      user.id,
      await quotedCheckoutInput(orders, product.id),
    );
    await dataSource.query(
      `UPDATE orders SET status = 'paid', payment_status = 'paid', paid_at = now()
       WHERE id = $1`,
      [checkout.orderId],
    );

    const report = await integrity.reconcile();
    expect(report.healthy).toBe(false);
    expect(report.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: 'order_reservation_status_mismatch',
          orderId: checkout.orderId,
        }),
      ]),
    );
    expect(report.repairedIssues).toHaveLength(0);
  });
});
