import 'reflect-metadata';
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { financeActions } from '../src/admin/finance-query.service';
import { PaymentAttemptStatus as Status } from '../src/common/enums/payment-attempt-status.enum';
import { PaymentReconciliationProcessor } from '../src/payments/payment-reconciliation.processor';
import { PaymentReverseService } from '../src/payments/payment-reverse.service';
import { Order, PaymentTransaction } from '../src/entities/entities';

test('SEP manual review is retried only by an explicit admin request', async () => {
  let claims = 0;
  const attempts = { getById: async () => ({ id: 'attempt', provider: 'sep', status: Status.MANUAL_REVIEW, gatewayToken: 'existing-token' }), beginVerify: async (_id: string, manual: boolean) => { assert.equal(manual, true); claims++; return null; } };
  const worker = new PaymentReconciliationProcessor(undefined as never, undefined as never, undefined as never, attempts as never, undefined as never, undefined as never, undefined as never, undefined as never, undefined as never);
  await worker.reconcileAttempt('attempt'); assert.equal(claims, 0);
  await worker.reconcileAttempt('attempt', true); assert.equal(claims, 1);
});

test('primary successful payments cannot be reversed by an admin for either provider', async () => {
  for (const provider of ['sep', 'zarinpal']) {
    const attempt = { id: 'attempt', provider, status: Status.SUCCEEDED, orderId: 'order', intentId: 'intent', referenceNumber: 'bank-ref' };
    const intent = { status: 'succeeded', succeededAttemptId: 'attempt' };
    const manager = { getRepository: (entity: unknown) => ({ findOne: async () => entity === PaymentTransaction ? attempt : entity === Order ? { id: 'order' } : null, save: async () => { throw new Error('must not save'); } }) };
    const reverse = new PaymentReverseService({ transaction: async (run: (manager: unknown) => Promise<void>) => run(manager) } as never, undefined as never, undefined as never, { lock: async () => intent } as never, undefined as never, undefined as never, undefined as never, undefined as never);
    await assert.rejects(reverse.request('attempt', 'ADMIN_REVERSE_REQUESTED'));
    assert.equal(financeActions({ ...attempt, attemptId: attempt.id, intentStatus: intent.status, primaryAttemptId: attempt.id }).canReverse, false);
  }
});
