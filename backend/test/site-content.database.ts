import 'reflect-metadata';
import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { DataSource } from 'typeorm';
import request = require('supertest');
import ds from '../src/data-source';
import { SiteContentService, PublicSiteContentController, AdminSiteContentController } from '../src/site-content/site-content.module';
import { AuthGuard,AdminGuard } from '../src/auth/guards';
import { AuditService } from '../src/audit/audit.service';
import { AuditLog,UserRole } from '../src/entities/entities';
import { seedUser } from './fixtures/core.fixture';

test('site content: admin edits reach public API, invalid content and stale writes rejected', {skip:process.env.SITE_CONTENT_DB_TEST!=='true'},async()=>{
  await ds.initialize();const r=ds.createQueryRunner();await r.connect();await r.startTransaction();
  let app:import('@nestjs/common').INestApplication|undefined;
  try{
    const db={getRepository:r.manager.getRepository.bind(r.manager),query:r.manager.query.bind(r.manager),transaction:r.manager.transaction.bind(r.manager)} as DataSource;
    const admin=await seedUser(db,{email:`content-${randomUUID()}@example.test`,role:UserRole.ADMIN});
    const service=new SiteContentService(db,new AuditService(db.getRepository(AuditLog)));
    const module=await Test.createTestingModule({controllers:[PublicSiteContentController,AdminSiteContentController],providers:[{provide:SiteContentService,useValue:service}]})
      .overrideGuard(AuthGuard).useValue({canActivate:(ctx:import('@nestjs/common').ExecutionContext)=>{const req=ctx.switchToHttp().getRequest();req.user={id:admin.id};return req.headers['x-test-role']!==undefined;}})
      .overrideGuard(AdminGuard).useValue({canActivate:(ctx:import('@nestjs/common').ExecutionContext)=>ctx.switchToHttp().getRequest().headers['x-test-role']==='admin'}).compile();
    app=module.createNestApplication();app.useGlobalPipes(new ValidationPipe({transform:true,whitelist:true,forbidNonWhitelisted:true}));await app.init();
    const http=app.getHttpServer();
    await request(http).get('/admin/site-content').expect(403);
    const original=(await request(http).get('/site-content').expect(200)).body;
    const input={contact:{...original.contact,address:'آدرس تست',phone:'۰۲۱-۱۲۳۴۵۶۷۸',hours:'شنبه ۹ تا ۱۸',locationUrl:'https://maps.google.com/?q=Tehran',introduction:'متن تست\nخط دوم'},policies:original.policies,expectedVersion:original.version};
    input.policies[0].sections[0].body='متن قوانین تست\nپاراگراف بعدی';
    await request(http).put('/admin/site-content').set('x-test-role','customer').send(input).expect(403);
    const saved=(await request(http).put('/admin/site-content').set('x-test-role','admin').send(input).expect(200)).body;
    assert.equal(saved.version,original.version+1);
    const published=(await request(http).get('/site-content').expect(200)).body;
    assert.equal(published.contact.address,input.contact.address);assert.equal(published.policies[0].sections[0].body,input.policies[0].sections[0].body);
    await request(http).put('/admin/site-content').set('x-test-role','admin').send(input).expect(409);
    for(const url of ['javascript:alert(1)','http://maps.google.com','https://user:pass@example.com'])await request(http).put('/admin/site-content').set('x-test-role','admin').send({...input,expectedVersion:saved.version,contact:{...input.contact,locationUrl:url}}).expect(400);
    await request(http).put('/admin/site-content').set('x-test-role','admin').send({expectedVersion:saved.version,policies:input.policies}).expect(400);
    await request(http).put('/admin/site-content').set('x-test-role','admin').send({...input,expectedVersion:saved.version,policies:input.policies.map(()=>input.policies[0])}).expect(400);
    await request(http).put('/admin/site-content').set('x-test-role','admin').send({...input,expectedVersion:saved.version,policies:input.policies.map((p:Record<string,unknown>,i:number)=>i===0?{...p,sections:[]}:p)}).expect(400);
    const cleared=(await request(http).put('/admin/site-content').set('x-test-role','admin').send({...input,expectedVersion:saved.version,contact:{...input.contact,phone:'',address:'',hours:'',locationUrl:''}}).expect(200)).body;
    assert.equal(cleared.contact.locationUrl,'');assert.equal(cleared.contact.phone,'');
  }finally{if(app)await app.close();await r.rollbackTransaction();await r.release();await ds.destroy();}
});
