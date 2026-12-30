import type { INestApplication } from '@nestjs/common';
import { DataSource } from 'typeorm';
import {
  CheckoutIdempotencyRecord,
  InventoryMovement,
  InventoryReservation,
  InventoryReservationLine,
  Order,
  Product,
} from '../../src/entities/entities';
import { OrdersService } from '../../src/orders/orders.service';
import {
  quotedCheckoutInput,
  seedProduct,
  seedUser,
} from '../fixtures/core.fixture';
import { createIntegrationApplication } from '../helpers/application';
import { resetIntegrationDatabase } from '../helpers/database';

const failurePoints = [
  {
    name: 'after order insert',
    trigger: `AFTER INSERT ON orders FOR EACH ROW`,
  },
  {
    name: 'after reservation line insert',
    trigger: `AFTER INSERT ON inventory_reservation_lines FOR EACH ROW`,
  },
  {
    name: 'after product reservedStock update',
    trigger: `AFTER UPDATE OF reserved_stock ON products FOR EACH ROW
      WHEN (NEW.reserved_stock > OLD.reserved_stock)`,
  },
  {
    name: 'after movement insert',
    trigger: `AFTER INSERT ON inventory_movements FOR EACH ROW`,
  },
  {
    name: 'after idempotency snapshot update',
    trigger: `AFTER UPDATE ON checkout_idempotency_records FOR EACH ROW
      WHEN (NEW.status_code IS NOT NULL)`,
  },
] as const;

describe('Task 24.1 checkout transaction failure injection', () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let orders: OrdersService;

  beforeAll(async () => {
    app = await createIntegrationApplication();
    dataSource = app.get(DataSource);
    orders = app.get(OrdersService);
  });
  beforeEach(async () => resetIntegrationDatabase(dataSource));
  afterAll(async () => app.close());

  test.each(failurePoints)('$name rolls back fully and the same request can retry', async ({ trigger }) => {
    const product = await seedProduct(dataSource, { stock: 2 });
    const user = await seedUser(dataSource);
    const input = await quotedCheckoutInput(orders, product.id);
    await installFailureTrigger(trigger);
    try {
      await expect(orders.checkout(user.id, input)).rejects.toBeDefined();
    } finally {
      await removeFailureTrigger();
    }

    await expectConsistentRollback(product.id);
    const retried = await orders.checkout(user.id, input);
    expect(retried.orderId).toBeTruthy();
    expect(await dataSource.getRepository(Order).count()).toBe(1);
  });

  test('deferred failure before transaction commit rolls back the response snapshot', async () => {
    const product = await seedProduct(dataSource, { stock: 2 });
    const user = await seedUser(dataSource);
    const input = await quotedCheckoutInput(orders, product.id);
    await dataSource.query(`
      CREATE OR REPLACE FUNCTION task24_fail_checkout() RETURNS trigger
      LANGUAGE plpgsql AS $$ BEGIN
        RAISE EXCEPTION 'TASK24_FAILURE_INJECTION';
      END $$;
      CREATE CONSTRAINT TRIGGER task24_failure_injection
        AFTER INSERT ON orders DEFERRABLE INITIALLY DEFERRED
        FOR EACH ROW EXECUTE FUNCTION task24_fail_checkout();
    `);
    try {
      await expect(orders.checkout(user.id, input)).rejects.toBeDefined();
    } finally {
      await removeFailureTrigger();
    }
    await expectConsistentRollback(product.id);
  });

  async function installFailureTrigger(trigger: string): Promise<void> {
    await dataSource.query(`
      CREATE OR REPLACE FUNCTION task24_fail_checkout() RETURNS trigger
      LANGUAGE plpgsql AS $$ BEGIN
        RAISE EXCEPTION 'TASK24_FAILURE_INJECTION';
      END $$;
      CREATE TRIGGER task24_failure_injection ${trigger}
      EXECUTE FUNCTION task24_fail_checkout();
    `);
  }

  async function removeFailureTrigger(): Promise<void> {
    for (const table of [
      'orders',
      'inventory_reservation_lines',
      'products',
      'inventory_movements',
      'checkout_idempotency_records',
    ]) {
      await dataSource.query(
        `DROP TRIGGER IF EXISTS task24_failure_injection ON ${table}`,
      );
    }
    await dataSource.query('DROP FUNCTION IF EXISTS task24_fail_checkout()');
  }

  async function expectConsistentRollback(productId: number): Promise<void> {
    expect(await dataSource.getRepository(Order).count()).toBe(0);
    expect(await dataSource.getRepository(InventoryReservation).count()).toBe(0);
    expect(await dataSource.getRepository(InventoryReservationLine).count()).toBe(0);
    expect(await dataSource.getRepository(InventoryMovement).count()).toBe(0);
    expect(await dataSource.getRepository(CheckoutIdempotencyRecord).count()).toBe(0);
    expect((await dataSource.getRepository(Product).findOneByOrFail({
      id: productId,
    })).reservedStock).toBe(0);
  }
});
