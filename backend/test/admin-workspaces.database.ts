import { ConfigService } from '@nestjs/config';
import { AdminService } from '../src/admin/admin.service';
import { OrderAdminLifecycleService } from '../src/admin/order-admin-lifecycle.service';
import { AuditService } from '../src/audit/audit.service';
import 'reflect-metadata';
import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import type { DataSource } from 'typeorm';
import dataSource from '../src/data-source';
import { AdminOverviewService } from '../src/admin/admin-overview.service';
import { AdminListQueryDto } from '../src/admin/dto/admin-list-query.dto';
import { Order, Product, ReturnRequest, PaymentTransaction, PaymentIntent, OrderItem, AuditLog, SiteSetting, InventoryMovement } from '../src/entities/entities';
import { OrderStatus } from '../src/common/enums/order-status.enum';
import { seedOrder, seedProduct, seedUser } from './fixtures/core.fixture';

test('admin lists search the database, paginate without overlap, filter inventory and return order details', { skip: process.env.ADMIN_WORKSPACE_DB_TEST !== 'true' }, async () => {
  await dataSource.initialize();
  const runner = dataSource.createQueryRunner(); await runner.connect(); await runner.startTransaction();
  try {
    const db = { getRepository: runner.manager.getRepository.bind(runner.manager), transaction: runner.manager.transaction.bind(runner.manager) } as DataSource;
    const service = new AdminOverviewService(db.getRepository(Order), db.getRepository(Product), db.getRepository(ReturnRequest), db.getRepository(PaymentTransaction), db.getRepository(PaymentIntent));
    const marker = `workspace-${randomUUID()}`;
    const user = await seedUser(db, { email: `${marker}@example.test` });
    const ids: number[] = [];
    for (let index = 0; index < 23; index++) {
      const product = await seedProduct(db, { sku: `${marker}-${index}`, slug: `${marker}-${index}`, title: `${marker} ${index}`, priceToman: index + 100, stock: index, published: index % 2 === 0 }); ids.push(product.id);
    }
    const query = (values: Partial<AdminListQueryDto>) => Object.assign(new AdminListQueryDto(), values);
    const first = await service.listProducts(query({ q: marker }));
    const second = await service.listProducts(query({ q: marker, page: 2 }));
    assert.equal(first.total, 23); assert.equal(first.items.length, 20); assert.equal(second.items.length, 3);
    assert.equal(new Set([...first.items, ...second.items].map((item) => item.id)).size, 23);
    assert.equal((await service.listProducts(query({ q: marker, status: 'out' }))).total, 1);
    assert.equal((await service.listProducts(query({ q: marker, status: 'low' }))).total, 5);
    assert.equal((await service.listProducts(query({ q: marker, status: 'draft' }))).total, 11);
    assert.equal((await service.listProducts(query({ q: marker, sort: 'price_asc' }))).items[0].priceToman, 100);
    const stockSorted = await service.listProducts(query({ q: marker, sort: 'stock_asc' }));
    assert.equal(stockSorted.items[0].availableStock, 0);
    const order = await seedOrder(db, user, { orderNumber: marker, status: OrderStatus.PAID });
    await db.getRepository(OrderItem).save({ orderId: order.id, productId: ids[0], title: 'Snapshot title', sku: 'SNAPSHOT', quantity: 2, unitPriceToman: '100', lineTotalToman: '200' });
    assert.equal((await service.listOrders(query({ q: marker, status: 'paid' }))).items[0].id, order.id);
    assert.equal((await service.listOrders(query({ q: marker, status: 'shipped' }))).total, 0);
    assert.equal((await service.orderDetails(order.id)).items[0].quantity, 2);
    const audit = new AuditService(db.getRepository(AuditLog));
    const admin = new AdminService(db.getRepository(Order), db.getRepository(SiteSetting), audit, new ConfigService(), db, undefined as never);
    await admin.updateProduct(ids[0], { priceToman: 700, stock: 8 }, user.id, { requestId: marker });
    assert.equal((await db.getRepository(Product).findOneByOrFail({ id: ids[0] })).priceToman, 700);
    assert.equal(await db.getRepository(InventoryMovement).countBy({ productId: ids[0] }), 1);
    await assert.rejects(admin.updateProduct(ids[0], { priceToman: 900, expectedUpdatedAt: '2000-01-01T00:00:00.000Z' }, user.id, { requestId: marker }));
    const lifecycle = new OrderAdminLifecycleService(db, undefined as never, audit);
    await lifecycle.transition(order.id, { status: OrderStatus.PROCESSING }, user.id, { requestId: marker });
    await assert.rejects(lifecycle.transition(order.id, { status: OrderStatus.SHIPPED }, user.id, { requestId: marker }));
    await lifecycle.transition(order.id, { status: OrderStatus.SHIPPED, carrier: 'پست', trackingCode: '123456789', shippedAt: new Date().toISOString() }, user.id, { requestId: marker });
    const shipped = await db.getRepository(Order).findOneByOrFail({ id: order.id });
    assert.equal(shipped.status, OrderStatus.SHIPPED); assert.equal(shipped.trackingCode, '123456789');
    assert.equal(await db.getRepository(AuditLog).countBy({ entityId: order.id, action: 'order.status_changed' }), 2);
    await assert.rejects(service.listOrders(query({ status: 'draft' })));
    await assert.rejects(service.listProducts(query({ status: 'paid' })));
    await assert.rejects(service.orderDetails(randomUUID()));
  } finally { await runner.rollbackTransaction(); await runner.release(); await dataSource.destroy(); }
});
