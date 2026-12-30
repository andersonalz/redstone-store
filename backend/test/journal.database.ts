import 'reflect-metadata';
import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { ValidationPipe,type INestApplication,type ExecutionContext } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { DataSource } from 'typeorm';
import request = require('supertest');
import ds from '../src/data-source';
import { JournalService,JournalController,AdminJournalController } from '../src/journal/journal.module';
import { AuthGuard,AdminGuard } from '../src/auth/guards';
import { AuditService } from '../src/audit/audit.service';
import { AuditLog,UserRole } from '../src/entities/entities';
import { seedUser } from './fixtures/core.fixture';
test('journal: private drafts, publish/edit/unpublish, slug conflicts, concurrency and deletion', {skip:process.env.JOURNAL_DB_TEST!=='true'},async()=>{
  await ds.initialize();const r=ds.createQueryRunner();await r.connect();await r.startTransaction();let app:INestApplication|undefined;
  try{
    const db={getRepository:r.manager.getRepository.bind(r.manager),query:r.manager.query.bind(r.manager),transaction:r.manager.transaction.bind(r.manager)} as DataSource;
    const marker=randomUUID();const admin=await seedUser(db,{email:`journal-${marker}@example.test`,role:UserRole.ADMIN});
    const module=await Test.createTestingModule({controllers:[JournalController,AdminJournalController],providers:[{provide:JournalService,useValue:new JournalService(db,new AuditService(db.getRepository(AuditLog)))}]})
      .overrideGuard(AuthGuard).useValue({canActivate:(ctx:ExecutionContext)=>{const req=ctx.switchToHttp().getRequest();req.user={id:admin.id};return !!req.headers['x-test-role'];}})
      .overrideGuard(AdminGuard).useValue({canActivate:(ctx:ExecutionContext)=>ctx.switchToHttp().getRequest().headers['x-test-role']==='admin'}).compile();
    app=module.createNestApplication();app.useGlobalPipes(new ValidationPipe({transform:true,whitelist:true,forbidNonWhitelisted:true}));await app.init();const http=app.getHttpServer();
    const input={slug:`test-${marker}`,title:`مجله ${marker}`,excerpt:'خلاصه تست',category:'آموزش',authorName:'نویسنده تست',readMinutes:3,coverUrl:'',status:'draft',content:[{heading:'تیتر تست',body:'متن تست\nپاراگراف دوم'}]};
    await request(http).get('/admin/journal').expect(403);await request(http).post('/admin/journal').set('x-test-role','customer').send(input).expect(403);
    const created=(await request(http).post('/admin/journal').set('x-test-role','admin').send(input).expect(201)).body;
    await request(http).get(`/journal/${input.slug}`).expect(404);
    assert.equal((await request(http).get(`/journal?q=${marker}`)).body.total,0);
    assert.equal((await request(http).get(`/admin/journal?q=${marker}&status=draft`).set('x-test-role','admin')).body.total,1);
    await request(http).post('/admin/journal').set('x-test-role','admin').send(input).expect(409);
    for(const coverUrl of ['javascript:alert(1)','http://example.com/image.jpg','https://user:pass@example.com/image.png'])await request(http).post('/admin/journal').set('x-test-role','admin').send({...input,slug:`bad-${randomUUID()}`,coverUrl}).expect(400);
    await request(http).post('/admin/journal').set('x-test-role','admin').send({...input,slug:'invalid slug'}).expect(400);
    await request(http).post('/admin/journal').set('x-test-role','admin').send({...input,content:[]}).expect(400);
    const published=(await request(http).put(`/admin/journal/${created.id}`).set('x-test-role','admin').send({...input,status:'published',expectedVersion:created.version}).expect(200)).body;
    assert.ok(published.publishedAt);assert.equal(published.version,2);
    const publicArticle=(await request(http).get(`/journal/${input.slug}`).expect(200)).body;assert.deepEqual(publicArticle.content,input.content);
    assert.equal((await request(http).get(`/journal?q=${marker}`)).body.total,1);
    await request(http).put(`/admin/journal/${created.id}`).set('x-test-role','admin').send({...input,expectedVersion:created.version}).expect(409);
    await request(http).put(`/admin/journal/${created.id}`).set('x-test-role','admin').send({...input,slug:'changed-address',expectedVersion:published.version}).expect(400);
    const unpublish=(await request(http).put(`/admin/journal/${created.id}`).set('x-test-role','admin').send({...input,expectedVersion:published.version}).expect(200)).body;
    await request(http).get(`/journal/${input.slug}`).expect(404);assert.equal((await request(http).get(`/journal?q=${marker}`)).body.total,0);
    await request(http).delete(`/admin/journal/${created.id}?expectedVersion=1`).set('x-test-role','admin').expect(409);
    await request(http).delete(`/admin/journal/${created.id}?expectedVersion=${unpublish.version}`).set('x-test-role','admin').expect(200);
    await request(http).get(`/admin/journal/${created.id}`).set('x-test-role','admin').expect(404);
  }finally{if(app)await app.close();await r.rollbackTransaction();await r.release();await ds.destroy();}
});
