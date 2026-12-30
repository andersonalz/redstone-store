import 'reflect-metadata';
import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import type { DataSource } from 'typeorm';
import ds from '../src/data-source';
import { AuditService } from '../src/audit/audit.service';
import { CartObservationService } from '../src/account/cart-observation';
import { CartReminderService } from '../src/account/cart-reminders';
import { AuditLog, Order, OrderItem, UserRole } from '../src/entities/entities';
import { OrderPaymentStatus } from '../src/common/enums/payment-status.enum';
import { PaymentAttemptStatus } from '../src/common/enums/payment-attempt-status.enum';
import { seedUser, seedProduct, seedOrder, seedPaymentAttempt } from './fixtures/core.fixture';

test('reminders respect settings, age, payment state and durable episode deduplication; failed delivery rolls back', {skip:process.env.CART_REMINDER_DB_TEST!=='true'}, async()=>{
  await ds.initialize();const r=ds.createQueryRunner();await r.connect();await r.startTransaction();
  try{
    // Isolate from saved local settings and existing carts; the outer rollback restores both.
    await r.query('UPDATE cart_reminder_settings SET enabled=false WHERE id=1');
    await r.query("UPDATE user_carts SET updated_at=now()+interval '1 day'");
    const db={getRepository:r.manager.getRepository.bind(r.manager),query:r.manager.query.bind(r.manager),transaction:r.manager.transaction.bind(r.manager)} as DataSource;
    const audit=new AuditService(db.getRepository(AuditLog));const carts=new CartObservationService(db);const reminders=new CartReminderService(db,audit);
    const marker=randomUUID();const admin=await seedUser(db,{email:`admin-${marker}@example.test`,role:UserRole.ADMIN});
    const buyer=await seedUser(db,{email:`buyer-${marker}@example.test`});const recent=await seedUser(db,{email:`recent-${marker}@example.test`});const disabled=await seedUser(db,{email:`disabled-${marker}@example.test`,status:'disabled'});
    const paid=await seedUser(db,{email:`paid-${marker}@example.test`});const banking=await seedUser(db,{email:`banking-${marker}@example.test`});
    const product=await seedProduct(db,{sku:marker,slug:marker,stock:100});
    const put=async(id:string,quantity=1)=>carts.sync(id,{userId:id,items:quantity?[{productId:product.id,quantity}]:[]});
    for(const user of [buyer,recent,disabled,paid,banking,admin])await put(user.id);
    await db.query(`UPDATE user_carts SET updated_at=now()-interval '20 minutes' WHERE user_id=ANY($1::uuid[])`,[[buyer.id,disabled.id,paid.id,banking.id,admin.id]]);
    const paidOrder=await seedOrder(db,paid);await db.getRepository(OrderItem).save({orderId:paidOrder.id,productId:product.id,title:product.title,sku:product.sku,quantity:1,unitPriceToman:'100',lineTotalToman:'100'});await db.getRepository(Order).update(paidOrder.id,{paymentStatus:OrderPaymentStatus.PAID});
    const bankOrder=await seedOrder(db,banking);await seedPaymentAttempt(db,bankOrder,{status:PaymentAttemptStatus.VERIFY_PENDING});
    assert.equal(await reminders.runOnce(),0);
    const config={enabled:true,waitMinutes:15,subject:'سبد منتظر شماست',body:'برای تکمیل خرید به سبد مراجعه کنید.'};
    await reminders.save(config,admin.id);
    assert.equal(await reminders.runOnce(),1);
    assert.equal(await reminders.runOnce(),0);
    const restarted=new CartReminderService(db,audit);assert.equal(await restarted.runOnce(),0);
    const [message]=await db.query('SELECT subject,body FROM support_messages WHERE recipient_id=$1',[buyer.id]);assert.equal(message.body,config.body);
    assert.equal((await db.query('SELECT * FROM support_messages WHERE recipient_id=$1',[disabled.id])).length,0);
    await put(buyer.id,2);await db.query(`UPDATE user_carts SET updated_at=now()-interval '20 minutes' WHERE user_id=$1`,[buyer.id]);
    await reminders.save({...config,body:'متن جدید',waitMinutes:1},admin.id);assert.equal(await reminders.runOnce(),0);
    await put(buyer.id,0);await put(buyer.id,1);await db.query(`UPDATE user_carts SET updated_at=now()-interval '20 minutes' WHERE user_id=$1`,[buyer.id]);assert.equal(await reminders.runOnce(),1);
    assert.equal((await db.query('SELECT * FROM support_messages WHERE recipient_id=$1',[buyer.id])).length,2);
    const [delivery]=await db.query('SELECT * FROM cart_reminder_deliveries WHERE user_id=$1 LIMIT 1',[buyer.id]);
    await assert.rejects(r.manager.transaction(async manager=>{await manager.query('INSERT INTO cart_reminder_deliveries(user_id,episode_id) VALUES($1,$2)',[buyer.id,delivery.episode_id]);}));
    // Another real database connection cannot claim the batch while this transaction owns the scheduler lock.
    const otherWorker=new CartReminderService(ds,audit);assert.equal(await otherWorker.runOnce(),0);
    await reminders.save({...config,enabled:false},admin.id);await put(recent.id,2);await db.query(`UPDATE user_carts SET updated_at=now()-interval '20 minutes' WHERE user_id=$1`,[recent.id]);assert.equal(await reminders.runOnce(),0);
    await reminders.save(config,admin.id);
    const brokenAudit={record:async()=>{throw new Error('injected audit failure');}} as unknown as AuditService;
    const broken=new CartReminderService(db,brokenAudit);await assert.rejects(broken.runOnce());
    assert.equal((await db.query('SELECT * FROM support_messages WHERE recipient_id=$1',[recent.id])).length,0);
    assert.equal((await db.query('SELECT * FROM cart_reminder_deliveries WHERE user_id=$1',[recent.id])).length,0);
    assert.equal(await reminders.runOnce(),1);assert.equal(await reminders.runOnce(),0);
    const history=await reminders.history({page:1,q:buyer.email});
    assert.equal(history.total,2);assert.equal(history.items.length,2);
    assert.ok(history.items.every((item:{body:string;userId:string})=>[config.body,'متن جدید'].includes(item.body)&&item.userId===buyer.id));
    assert.deepEqual(new Set(history.items.map((item:{body:string})=>item.body)),new Set([config.body,'متن جدید']));
    assert.equal((await reminders.history({page:2,q:buyer.email})).items.length,0);
    assert.equal((await reminders.history({page:1,q:randomUUID()})).total,0);
    const oldMessage=history.items[0].episodeId;
    await db.query('DELETE FROM support_messages WHERE id=(SELECT message_id FROM cart_reminder_deliveries WHERE user_id=$1 AND episode_id=$2)',[buyer.id,oldMessage]);
    const preserved=(await reminders.history({page:1,q:buyer.email})).items.find((item:{episodeId:string})=>item.episodeId===oldMessage);
    assert.equal(preserved.body,history.items[0].body);assert.equal(preserved.messageAvailable,false);
  }finally{await r.rollbackTransaction();await r.release();await ds.destroy();}
});
