import 'dotenv/config';
import * as assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { DataSource } from 'typeorm';
import { validate } from 'class-validator';
import { SupportService } from '../src/support/support.service';
import { SendSupportMessageDto } from '../src/support/support.dto';

test('support messages persist, deduplicate, paginate and enforce recipient ownership', async () => {
  const database = new DataSource({ type: 'postgres', url: process.env.DATABASE_URL });
  await database.initialize();
  const runner = database.createQueryRunner();
  await runner.connect();
  await runner.startTransaction();
  try {
    const senderId = randomUUID(); const recipientId = randomUUID(); const otherId = randomUUID();
    for (const [id, role] of [[senderId, 'admin'], [recipientId, 'customer'], [otherId, 'customer']]) {
      await runner.query(`INSERT INTO users (id, email, full_name, password_hash, role, status) VALUES ($1, $2, 'Support test', 'unused-test-hash', $3, 'active')`, [id, `${id}@example.invalid`, role]);
    }
    const scoped = {
      query: (sql: string, values: unknown[]) => runner.manager.query(sql, values),
      transaction: (callback: (manager: typeof runner.manager) => Promise<unknown>) => runner.manager.transaction(callback),
    } as unknown as DataSource;
    const service = new SupportService(scoped, undefined!, undefined!, undefined!, undefined!);
    const input = { id: randomUUID(), recipientId, subject: 'Test subject', body: 'Private support message' };
    await service.sendMessage(senderId, input);
    await service.sendMessage(senderId, input);
    const own = await service.userMessages(recipientId, 1);
    assert.equal(own.messages.length, 1);
    assert.equal(own.messages[0].body, input.body);
    assert.equal(own.messages[0].readAt, null);
    assert.equal((await service.userMessages(otherId, 1)).messages.length, 0);
    await assert.rejects(service.readMessage(otherId, input.id));
    await service.readMessage(recipientId, input.id);
    assert.ok((await service.userMessages(recipientId, 1)).messages[0].readAt);
    await assert.rejects(service.sendMessage(senderId, { ...input, body: 'Changed payload' }));
    await assert.rejects(service.sendMessage(senderId, { ...input, id: randomUUID(), recipientId: randomUUID() }));
    for (let i = 0; i < 21; i++) await service.sendMessage(senderId, { ...input, id: randomUUID() });
    const first = await service.userMessages(recipientId, 1);
    const second = await service.userMessages(recipientId, 2);
    assert.equal(first.messages.length, 20); assert.equal(first.hasMore, true);
    assert.equal(second.messages.length, 2); assert.equal(second.hasMore, false);
    assert.equal(new Set([...first.messages, ...second.messages].map((m) => m.id)).size, 22);
    assert.equal((await service.recipients(recipientId.slice(0, 12)))[0].id, recipientId);
    assert.equal((await service.recipients('x')).length, 0);
    const invalid = Object.assign(new SendSupportMessageDto(), { ...input, subject: '   ', body: ' ' });
    assert.ok((await validate(invalid)).length >= 2);
  } finally {
    await runner.rollbackTransaction(); await runner.release(); await database.destroy();
  }
});
