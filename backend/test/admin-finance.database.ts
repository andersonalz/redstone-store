import 'reflect-metadata';
import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import type { DataSource } from 'typeorm';
import dataSource from '../src/data-source';
import { FinanceQueryService } from '../src/admin/finance-query.service';
import { FinanceListQueryDto } from '../src/admin/dto/finance-list-query.dto';
import { AuditService } from '../src/audit/audit.service';
import { FinancialReviewService } from '../src/payments/financial-review.service';
import { PaymentAttemptStatus } from '../src/common/enums/payment-attempt-status.enum';
import { PaymentIntentStatus } from '../src/common/enums/payment-intent-status.enum';
import { AuditLog, FinancialReview, PaymentIntent, PaymentTransaction } from '../src/entities/entities';
import { seedOrder, seedPaymentAttempt, seedUser } from './fixtures/core.fixture';

test('finance lists paginate joined records, filter and redact; financial actions enforce real state', { skip: process.env.ADMIN_FINANCE_DB_TEST !== 'true' }, async () => {
  await dataSource.initialize(); const runner = dataSource.createQueryRunner(); await runner.connect(); await runner.startTransaction();
  try {
    const db = { getRepository: runner.manager.getRepository.bind(runner.manager), transaction: runner.manager.transaction.bind(runner.manager) } as DataSource;
    const audit = new AuditService(db.getRepository(AuditLog)); const service = new FinanceQueryService(db, audit);
    const marker = `finance-${randomUUID()}`; const user = await seedUser(db, { email: `${marker}@example.test` });
    const order = await seedOrder(db, user, { orderNumber: marker });
    const ids: string[] = []; const reviewIds: string[] = [];
    for (let index = 0; index < 23; index++) {
      const attempt = await seedPaymentAttempt(db, order, { attemptNumber: index + 1, provider: index % 2 ? 'zarinpal' : 'sep', status: PaymentAttemptStatus.MANUAL_REVIEW, referenceNumber: `reference-${index}`, errorCode: marker, createdAt: new Date('2026-12-09T20:45:00Z') }); ids.push(attempt.id);
      const review = await db.getRepository(FinancialReview).save({ paymentTransactionId: attempt.id, paymentIntentId: attempt.intentId, orderId: order.id, status: index === 22 ? 'resolved' : 'open', reason: marker, details: { password: 'must-not-leak', evidence: 'safe' }, resolution: index === 22 ? 'no_charge_confirmed' : null, resolutionNote: index === 22 ? 'Bank evidence reviewed' : null, resolvedAt: index === 22 ? new Date() : null, resolvedBy: index === 22 ? user.id : null }); reviewIds.push(review.id);
    }
    const query = (values: Partial<FinanceListQueryDto>) => Object.assign(new FinanceListQueryDto(), values);
    const first = await service.list(query({ q: marker })); const next = await service.list(query({ q: marker, page: 2 }));
    assert.equal(first.total, 23); assert.equal(first.items.length, 20); assert.equal(next.items.length, 3);
    assert.equal(new Set([...first.items, ...next.items].map((row) => row.id)).size, 23);
    assert.equal((await service.list(query({ q: marker, provider: 'zarinpal' }))).total, 11);
    assert.equal((await service.list(query({ q: marker, status: 'succeeded' }))).total, 0);
    assert.equal((await service.list(query({ q: marker, from: '2026-12-10', to: '2026-12-10' }))).total, 23);
    assert.equal((await service.list(query({ q: marker, to: '2026-12-09' }))).total, 0);
    const reviews = await service.list(query({ q: marker, status: 'open' }), true);
    assert.equal(reviews.total, 22); assert.equal(reviews.summary.open, 22);
    assert.ok(reviewIds.includes(reviews.items[0].id)); assert.ok(ids.includes(reviews.items[0].attemptId));
    assert.equal(reviews.items[0].orderNumber, marker); assert.ok(!JSON.stringify(reviews).includes('must-not-leak'));
    const resolved = await service.list(query({ q: marker, status: 'resolved' }), true); assert.equal(resolved.total, 1); assert.equal(resolved.items[0].resolvedByName, user.fullName);
    await assert.rejects(service.list(query({ from: '2026-12-10', to: '2026-12-01' })));
    await assert.rejects(service.list(query({ status: 'open' })));
    await assert.rejects(service.list(query({ status: 'succeeded' }), true));
    await assert.rejects(service.actionTarget(randomUUID(), 'reverse', user.id));
    await assert.rejects(service.actionTarget(ids[0], 'reconcile', user.id));
    await service.actionTarget(ids[1], 'reconcile', user.id);
    await db.getRepository(PaymentTransaction).update(ids[0], { gatewayToken: 'stored-gateway-token' });
    await service.actionTarget(ids[0], 'reconcile', user.id);
    assert.equal(await db.getRepository(AuditLog).countBy({ entityId: ids[1], action: 'payment.admin_reconcile_requested' }), 1);
    const attempt = await db.getRepository(PaymentTransaction).findOneByOrFail({ id: ids[0] });
    await db.getRepository(PaymentIntent).update(attempt.intentId, { status: PaymentIntentStatus.SUCCEEDED, succeededAttemptId: attempt.id });
    await db.getRepository(PaymentTransaction).update(attempt.id, { status: PaymentAttemptStatus.SUCCEEDED });
    await assert.rejects(service.actionTarget(ids[0], 'reverse', user.id));
    const resolutionService = new FinancialReviewService(db, audit, undefined as never);
    await assert.rejects(resolutionService.resolve(reviewIds[1], 'paid', 'Bank evidence checked', user.id));
    await assert.rejects(resolutionService.resolve(reviewIds[1], 'reversed', 'Bank evidence checked', user.id));
    await resolutionService.resolve(reviewIds[1], 'no_charge_confirmed', 'Bank confirmed no charge', user.id);
    assert.equal((await db.getRepository(FinancialReview).findOneByOrFail({ id: reviewIds[1] })).status, 'resolved');
    assert.equal((await service.list(query({ q: marker, status: 'open' }), true)).total, 21);
  } finally { await runner.rollbackTransaction(); await runner.release(); await dataSource.destroy(); }
});
