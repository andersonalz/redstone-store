import 'reflect-metadata';
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import type { DataSource } from 'typeorm';
import ds from '../src/data-source';
import { CartObservationService, CartListQuery } from '../src/account/cart-observation';
import { Order, OrderItem } from '../src/entities/entities';
import { OrderPaymentStatus } from '../src/common/enums/payment-status.enum';
import { seedUser, seedProduct, seedOrder } from './fixtures/core.fixture';
test('cart observation tracks real user items, preserves idle time and settles paid quantities without resurrection', { skip: process.env.CART_DB_TEST !== 'true' }, async()=>{
  await ds.initialize();const r=ds.createQueryRunner();await r.connect();await r.startTransaction();
  try {
    const db={getRepository:r.manager.getRepository.bind(r.manager),query:r.manager.query.bind(r.manager)} as DataSource;
    const marker=randomUUID();const user=await seedUser(db,{email:`cart-${marker}@example.test`});const other=await seedUser(db,{email:`other-${marker}@example.test`});
    const product=await seedProduct(db,{sku:marker,slug:marker});const service=new CartObservationService(db);
    const snapshot={userId:user.id,items:[{productId:product.id,quantity:3}]};
    await service.sync(user.id,snapshot);await service.sync(other.id,{userId:other.id,items:[]});
    const query=Object.assign(new CartListQuery(),{q:user.email});let list=await service.list(query);assert.equal(list.total,1);assert.equal(list.items[0].items[0].quantity,3);assert.equal(list.items[0].items[0].priceToman,product.priceToman);
    await assert.rejects(service.sync(other.id,snapshot));
    await db.query("UPDATE user_carts SET updated_at=now()-interval '20 minutes' WHERE user_id=$1",[user.id]);
    await service.sync(user.id,snapshot);assert.equal((await service.list(Object.assign(new CartListQuery(),{q:user.email,idleMinutes:15}))).total,1);
    const order=await seedOrder(db,user);await db.getRepository(OrderItem).save({orderId:order.id,productId:product.id,sku:product.sku,title:product.title,quantity:1,unitPriceToman:String(product.priceToman),lineTotalToman:String(product.priceToman)});
    await db.getRepository(Order).update(order.id,{paymentStatus:OrderPaymentStatus.PAID});
    list=await service.list(query);assert.equal(list.items[0].items[0].quantity,2);
    await service.sync(user.id,snapshot);assert.equal((await service.list(query)).items[0].items[0].quantity,2);
    await service.sync(user.id,{userId:user.id,items:[]});assert.equal((await service.list(query)).total,0);
    await service.sync(user.id,snapshot);assert.equal((await service.list(query)).items[0].items[0].quantity,3);
  }finally{await r.rollbackTransaction();await r.release();await ds.destroy();}
});
