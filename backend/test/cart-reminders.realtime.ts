import 'reflect-metadata';
import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { DataSource } from 'typeorm';
import request = require('supertest');
import ds from '../src/data-source';
import { AuditService } from '../src/audit/audit.service';
import { AuditLog, ContactMessage, NewsletterSubscription, Order, SparePartRequest, UserRole } from '../src/entities/entities';
import { CartObservationController, CartObservationService } from '../src/account/cart-observation';
import { CartReminderController, CartReminderService } from '../src/account/cart-reminders';
import { SupportController } from '../src/support/support.controller';
import { SupportService } from '../src/support/support.service';
import { AuthGuard, AdminGuard } from '../src/auth/guards';
import { seedUser, seedProduct } from './fixtures/core.fixture';

async function main() {
  if(process.env.CART_REMINDER_REALTIME_TEST!=='true') throw new Error('Explicit test opt-in required');
  await ds.initialize();
  const runner=ds.createQueryRunner();const blocker=ds.createQueryRunner();
  await runner.connect();await blocker.connect();
  let app: INestApplication | undefined;
  const ids:string[]=[];let productId:number|undefined;let original:any;
  try {
    // Keep the live worker away from this temporary configuration. Existing carts
    // remain untouched and locked out of the test worker's SKIP LOCKED batch.
    await runner.query('SELECT pg_advisory_lock(73812421)');
    [original]=await runner.query('SELECT * FROM cart_reminder_settings WHERE id=1');
    await blocker.startTransaction();await blocker.query('SELECT user_id FROM user_carts FOR UPDATE');
    const marker=randomUUID();
    const admin=await seedUser(ds,{email:`reminder-admin-${marker}@example.test`,role:UserRole.ADMIN});ids.push(admin.id);
    const buyer=await seedUser(ds,{email:`reminder-buyer-${marker}@example.test`});ids.push(buyer.id);
    const empty=await seedUser(ds,{email:`reminder-empty-${marker}@example.test`});ids.push(empty.id);
    const product=await seedProduct(ds,{sku:marker,slug:marker,stock:100});productId=product.id;
    const db={getRepository:runner.manager.getRepository.bind(runner.manager),query:runner.query.bind(runner),transaction:runner.manager.transaction.bind(runner.manager)} as unknown as DataSource;
    const audit=new AuditService(db.getRepository(AuditLog));
    const support=new SupportService(db,db.getRepository(ContactMessage),db.getRepository(SparePartRequest),db.getRepository(NewsletterSubscription),db.getRepository(Order));
    const module=await Test.createTestingModule({imports:[ScheduleModule.forRoot()],controllers:[CartObservationController,CartReminderController,SupportController],providers:[CartReminderService,CartObservationService,{provide:DataSource,useValue:db},{provide:AuditService,useValue:audit},{provide:SupportService,useValue:support}]})
      .overrideGuard(AuthGuard).useValue({canActivate:(ctx:any)=>{const req=ctx.switchToHttp().getRequest();req.user={id:req.headers['x-test-user']};return ids.includes(req.user.id);}})
      .overrideGuard(AdminGuard).useValue({canActivate:(ctx:any)=>ctx.switchToHttp().getRequest().user.id===admin.id}).compile();
    app=module.createNestApplication();await app.init();
    const http=app.getHttpServer();
    const inbox=async(id:string)=>(await request(http).get('/support/messages').set('x-test-user',id).expect(200)).body.messages;
    const config={enabled:true,waitMinutes:1,subject:`تست یادآوری ${marker}`,body:'این پیام تست خودکار یک دقیقه‌ای است.'};
    await request(http).put('/admin/carts/reminder-settings').set('x-test-user',admin.id).send(config).expect(200);
    for(const user of [buyer,empty])await request(http).put('/account/cart').set('x-test-user',user.id).send({userId:user.id,items:[{productId:product.id,quantity:1}]}).expect(200);
    await request(http).put('/account/cart').set('x-test-user',empty.id).send({userId:empty.id,items:[]}).expect(200);
    assert.equal((await inbox(buyer.id)).length,0);
    console.log('START: real Nest scheduler, 1 minute, populated cart and emptied cart; no backdating.');
    for(let tick=1;tick<=5;tick++) {
      await new Promise(resolve=>setTimeout(resolve,25000));
      const messages=await inbox(buyer.id);const emptyMessages=await inbox(empty.id);
      assert.equal(emptyMessages.length,0);
      if(tick===1)assert.equal(messages.length,0);
      if(tick>=4){assert.equal(messages.length,1);assert.equal(messages[0].subject,config.subject);assert.equal(messages[0].body,config.body);}
      console.log(`${tick*25}s: buyer inbox=${messages.length}, empty cart inbox=${emptyMessages.length}`);
    }
    const messages=await inbox(buyer.id);
    await request(http).patch(`/support/messages/${messages[0].id}/read`).set('x-test-user',buyer.id).expect(200);
    assert.ok((await inbox(buyer.id))[0].readAt);
    await request(http).put('/account/cart').set('x-test-user',buyer.id).send({userId:buyer.id,items:[]}).expect(200);
    await app.get(CartReminderService).scheduled();
    assert.equal((await inbox(buyer.id)).length,1);assert.equal((await inbox(empty.id)).length,0);
    console.log('PASS: inbox delivery and read, subsequent automatic cycles deduplicated, empty carts receive zero messages.');
  } finally {
    if(app)await app.close();
    if(original)await runner.query('UPDATE cart_reminder_settings SET enabled=$1,wait_minutes=$2,subject=$3,body=$4,updated_by=$5,updated_at=$6,last_run_at=$7,last_error=$8,last_sent_count=$9 WHERE id=1',[original.enabled,original.wait_minutes,original.subject,original.body,original.updated_by,original.updated_at,original.last_run_at,original.last_error,original.last_sent_count]);
    if(ids.length){await runner.query("DELETE FROM audit_logs WHERE actor_user_id=ANY($1::uuid[])",[ids]);await runner.query('DELETE FROM support_messages WHERE sender_id=ANY($1::uuid[]) OR recipient_id=ANY($1::uuid[])',[ids]);await runner.query('DELETE FROM users WHERE id=ANY($1::uuid[])',[ids]);}
    if(productId)await runner.query('DELETE FROM products WHERE id=$1',[productId]);
    if(blocker.isTransactionActive)await blocker.rollbackTransaction();await blocker.release();
    await runner.query('SELECT pg_advisory_unlock(73812421)');await runner.release();await ds.destroy();
    console.log('CLEANUP: original settings restored; test fixtures removed.');
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
