import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const read = (relative) => readFileSync(resolve(root, relative), 'utf8');
const checks = [];
const check = (name, fn) => {
  fn();
  checks.push(name);
};

const entities = read('src/entities/entities.ts');
const migrations = read('src/migrations/index.ts');
const hardeningMigration = read('src/migrations/1722200000018-payment-orchestrator-hardening.ts');
const closureMigration = read('src/migrations/1722200000020-payment-orchestrator-closure.ts');
const paymentController = read('src/payments/payments.controller.ts');
const selfTest = read('scripts/task25-self-test.mjs');
const packageJson = JSON.parse(read('package.json'));
const integrationRunner = read('scripts/run-task25-integration.mjs');
const integrationSuiteRunner = read('scripts/run-integration-tests.mjs');
const operationKeys = read('src/payments/payment-operation-key.ts');
const attempts = read('src/payments/payment-attempt.service.ts');
const reconciliation = read('src/payments/payment-reconciliation.processor.ts');
const reverse = read('src/payments/payment-reverse.service.ts');
const lifecycle = read('src/orders/order-lifecycle.service.ts');
const intents = read('src/payments/payment-intent.service.ts');
const orders = read('src/orders/orders.service.ts');
const admin = read('src/admin/admin-overview.service.ts');
const returns = read('src/returns/return-management.service.ts');
const callback = read('src/payments/payment-callback-inbox.service.ts');
const sepClient = read('src/payments/providers/sep/sep.client.ts');
const outboxProcessor = read('src/outbox/outbox.processor.ts');
const outboxPublisher = read('src/outbox/outbox.publisher.ts');
const nativeRecovery = read('test/integration/payment-recovery.native.integration.spec.ts');
const crashWorker = read('test/fixtures/postgres-payment-crash-worker.cjs');
const releaseWorkflow = read('../.github/workflows/production-v1.yml');
const localWindowsSelfTest = read('../scripts/test-task25-local.ps1');
const redisConnectionCheck = read('scripts/check-redis-connection.mjs');

check('token retry state is persisted', () => {
  assert.match(entities, /tokenAttemptCount/);
  assert.match(entities, /tokenResolutionDeadline/);
  assert.match(hardeningMigration, /token_attempt_count/);
  assert.match(hardeningMigration, /token_resolution_deadline/);
  assert.match(migrations, /1722200000018-payment-orchestrator-hardening/);
});

check('all unresolved attempts are locked before creating a new attempt', () => {
  assert.match(attempts, /let allAttempts[\s\S]*setLock\('pessimistic_write'\)/);
  assert.match(attempts, /const blocking = allAttempts\.find/);
  assert.match(attempts, /PAYMENT_ATTEMPT_IN_PROGRESS/);
});

check('manual review and succeeded drift retain the reservation', () => {
  assert.match(attempts, /BANK_RESOLUTION_PENDING[\s\S]*PaymentAttemptStatus\.MANUAL_REVIEW/);
  assert.match(attempts, /BANK_RESOLUTION_PENDING[\s\S]*PaymentAttemptStatus\.SUCCEEDED/);
  assert.match(attempts, /PaymentIntentStatus\.FINANCIAL_REVIEW/);
});

check('token retry has a finite budget and resolution deadline', () => {
  assert.match(reconciliation, /MAX_TOKEN_ATTEMPTS\s*=\s*5/);
  assert.match(attempts, /beginTokenRetry/);
  assert.match(reconciliation, /markTokenRetryExhaustedNoCharge/);
  assert.match(reconciliation, /token_retry_exhausted_without_bank_identity/);
  assert.match(lifecycle, /expireAfterConfirmedNoCharge/);
});

check('token-ready and redirected attempts use server-to-server receipt recovery', () => {
  assert.match(reconciliation, /PaymentAttemptStatus\.TOKEN_READY/);
  assert.match(reconciliation, /PaymentAttemptStatus\.REDIRECTED/);
  assert.match(reconciliation, /resolveReceiptAndVerify/);
  assert.match(reconciliation, /getTransactionReceipt/);
  assert.match(sepClient, /SEP_RECEIPT/);
});

check('callback kicks are coalesced without losing a wakeup', () => {
  assert.match(reconciliation, /kickScheduled/);
  assert.match(reconciliation, /rerunRequested/);
  assert.match(reconciliation, /if \(this\.running\) \{/);
  assert.match(reconciliation, /do \{/);
  assert.match(reconciliation, /while \(this\.rerunRequested/);
});

check('expired verifying leases are recovered before a new lease is written', () => {
  const recovery = reconciliation.indexOf('row.status === PaymentAttemptStatus.VERIFYING');
  const leaseWrite = reconciliation.indexOf('row.nextRetryAt = leaseUntil', recovery);
  assert.ok(recovery >= 0 && leaseWrite > recovery);
  assert.match(reconciliation, /row\.status = PaymentAttemptStatus\.VERIFY_RETRY_PENDING/);
});

check('reverse provider calls honor one active lease', () => {
  assert.match(reverse, /claimOwned = false/);
  assert.match(reverse, /!claimOwned && attempt\.nextRetryAt/);
  assert.match(reverse, /manual\/admin request overwrite an in-flight provider-call/);
  assert.match(reconciliation, /reconcileAttempt\(id, false, true\)/);
});

check('payment intent is the API payment-status authority', () => {
  assert.match(intents, /paymentStatusFromIntent/);
  assert.match(intents, /\.orIgnore\(\)/);
  assert.match(orders, /paymentStatusFromIntent/);
  assert.match(admin, /paymentStatusFromIntent/);
  assert.match(returns, /PaymentIntentStatus\.REFUNDED/);
});

check('Verify validates original and effective SEP amounts', () => {
  const finalization = read('src/payments/payment-finalization.service.ts');
  assert.match(finalization, /detail\.OrginalAmount/);
  assert.match(finalization, /detail\.AffectiveAmount/);
});

check('callback remains inbox-only and durable', () => {
  assert.match(callback, /eventFingerprint/);
  assert.doesNotMatch(callback, /verifyTransaction\s*\(/);
});

check('unknown callback tokens require a server receipt before adoption', () => {
  assert.match(reconciliation, /identityValid/);
  assert.match(reconciliation, /'server_receipt'/);
  assert.match(attempts, /source: 'server_receipt'/);
});

check('browser callback state never confirms a payment outcome', () => {
  const processInboxStart = reconciliation.indexOf('private async processInbox');
  const receiptStart = reconciliation.indexOf('private async resolveReceiptAndVerify');
  const processInbox = reconciliation.slice(processInboxStart, receiptStart);
  assert.doesNotMatch(processInbox, /markFailed\(/);
  assert.doesNotMatch(processInbox, /markCanceled\(/);
  assert.match(processInbox, /resolveReceiptAndVerify/);
});

check('bank evidence has one shared release predicate', () => {
  assert.match(attempts, /export function hasBankEvidence/);
  assert.match(lifecycle, /attempts\.some\(hasBankEvidence\)/);
  assert.equal((lifecycle.match(/attempts\.some\(hasBankEvidence\)/g) ?? []).length, 2);
});

check('Reverse requires an exact provider reference', () => {
  assert.match(reverse, /returnedReferences\.every\(\(value\) => value === referenceNumber\)/);
  assert.doesNotMatch(reverse, /!response\.ReferenceNumber/);
});

check('Outbox publishes through an idempotent external sink', () => {
  assert.match(outboxProcessor, /await this\.publisher\.publish\(event\)/);
  assert.match(outboxPublisher, /Idempotency-Key/);
  assert.match(outboxPublisher, /X-Redstone-Signature/);
  assert.match(outboxPublisher, /OUTBOX_WEBHOOK_URL is required in production/);
});

check('receipt lookup errors retry until financial-review exhaustion', () => {
  assert.doesNotMatch(reconciliation, /RECEIPT_PERMANENT_FAILURE/);
  assert.match(reconciliation, /RECEIPT_RETRY_EXHAUSTED/);
  assert.match(reconciliation, /scheduleVerifyRetry/);
});

check('successful Reverse settles unpaid reservations exactly once', () => {
  assert.match(reverse, /settleAfterSuccessfulReverse/);
  assert.match(lifecycle, /async settleAfterSuccessfulReverse/);
  assert.match(lifecycle, /another_bank_identity_is_unresolved/);
  assert.match(lifecycle, /OrderPaymentStatus\.REVERSED/);
  assert.match(lifecycle, /this\.inventory\.release/);
  assert.match(lifecycle, /this\.coupons\.release/);
});

check('native recovery suite uses real SIGKILL crash boundaries', () => {
  assert.match(nativeRecovery, /SIGKILL/);
  for (const mode of ['callback-persist', 'verify-lease', 'reverse-lease', 'finalization-open']) {
    assert.match(crashWorker, new RegExp(mode));
  }
});

check('release workflow migrates the production schema from 0019 to 0020', () => {
  assert.match(releaseWorkflow, /LATEST_MIGRATION:\s*['"]?1722200000020/);
  assert.match(releaseWorkflow, /PREVIOUS_MIGRATION:\s*['"]?1722200000019/);
});

check('lost Token responses never overwrite bank identities or duplicate operation keys', () => {
  assert.match(attempts, /transaction\.gatewayToken && transaction\.gatewayToken !== gatewayToken/);
  assert.match(attempts, /reason: 'lost_token_response_race'/);
  assert.match(attempts, /splitFromAttemptId/);
  assert.match(attempts, /sourceOperationKey/);
  assert.match(attempts, /split\.tokenOperationKey = paymentOperationKey\(split\.provider, split\.id, 'token', 1\)/);
  assert.doesNotMatch(attempts, /tokenOperationKey: transaction\.tokenOperationKey/);
  assert.match(attempts, /duplicate\/late Token response must not move Callback\/Verify\/Reverse/);
  assert.match(attempts, /PaymentAttemptStatus\.CALLBACK_RECEIVED|PaymentAttemptStatus\.TOKEN_READY/);
  const payments = read('src/payments/payments.service.ts');
  assert.match(payments, /const receivedAttempt = await this\.attempts\.markTokenReceived/);
  assert.match(payments, /markRedirected\(receivedAttempt\.id/);
});

check('one terminal Attempt cannot downgrade an unresolved Intent aggregate', () => {
  assert.match(attempts, /export function aggregatePaymentState/);
  assert.match(attempts, /attempts\.some\(hasBankEvidence\)/);
  assert.match(attempts, /const aggregate = aggregatePaymentState\(attempts\)/);
  assert.match(attempts, /Global financial lock order: every Attempt -> Intent -> Order/);
  assert.match(lifecycle, /intent\.status = hasManualReview/);
});

check('Intent terminal timestamps follow aggregate state transitions', () => {
  assert.match(intents, /intent\.canceledAt = null/);
  assert.match(intents, /intent\.expiredAt = null/);
  assert.match(intents, /intent\.reversedAt = null/);
  assert.match(intents, /intent\.canceledAt \?\?= changedAt/);
  assert.match(intents, /intent\.expiredAt \?\?= changedAt/);
  assert.match(intents, /intent\.reversedAt \?\?= changedAt/);
});

check('token exhaustion first closes the Attempt then releases Commerce reservations', () => {
  assert.match(attempts, /async markTokenRetryExhaustedNoCharge/);
  assert.match(attempts, /SEP_TOKEN_RETRY_EXHAUSTED_NO_BANK_IDENTITY/);
  assert.match(reconciliation, /const marked = await this\.attempts\.markTokenRetryExhaustedNoCharge/);
});

check('reversed is a stable aggregate terminal state', () => {
  assert.match(attempts, /PaymentIntentStatus\.REVERSED/);
  assert.match(attempts, /attempt\.status === PaymentAttemptStatus\.REVERSED\) return false/);
});

check('SEP calls have persisted internal operation identities', () => {
  assert.match(entities, /tokenOperationKey/);
  assert.match(entities, /verifyOperationKey/);
  assert.match(entities, /reverseOperationKey/);
  assert.match(operationKeys, /sep:\$\{operation\}:\$\{attemptId\}:\$\{attemptCount\}/);
  assert.match(closureMigration, /token_operation_key/);
  assert.match(closureMigration, /verify_operation_key/);
  assert.match(closureMigration, /reverse_operation_key/);
  assert.match(closureMigration, /token_attempt_count > 0/);
  assert.match(closureMigration, /verify_attempt_count > 0/);
  assert.match(closureMigration, /reverse_attempt_count > 0/);
  assert.match(migrations, /1722200000020-payment-orchestrator-closure/);
});

check('payment resume is read-only, payable-only and retry remains POST', () => {
  assert.match(paymentController, /@Get\('orders\/:orderId\/resume'\)/);
  assert.match(paymentController, /@Post\('orders\/:orderId\/retry'\)/);
  assert.match(attempts, /async findReusableRedirect/);
  assert.match(attempts, /code: 'ORDER_NOT_PAYABLE'/);
  assert.match(attempts, /order\.status !== OrderStatus\.PENDING_PAYMENT/);
  assert.match(attempts, /inventoryReservationStatus !== InventoryReservationStatus\.RESERVED/);
});

check('self-test runs build, Fake SEP boundaries and native recovery suites', () => {
  assert.match(selfTest, /resolvePnpmCommand/);
  assert.match(selfTest, /'typecheck'/);
  assert.match(selfTest, /'lint'/);
  assert.match(selfTest, /'build'/);
  assert.match(selfTest, /\[\.\.\.packageManager\.prefixArgs, 'run', script\]/);
  assert.match(selfTest, /NATIVE_POSTGRES: 'true'/);
  assert.match(selfTest, /NATIVE_POSTGRES_17: 'true'/);
  assert.match(integrationRunner, /payment\.integration\.spec\.ts/);
  assert.match(integrationRunner, /cancel-recheckout\.integration\.spec\.ts/);
  assert.match(integrationRunner, /reservation-expiry\.integration\.spec\.ts/);
  assert.match(integrationRunner, /payment-recovery\.native\.integration\.spec\.ts/);
});

check('integration runners fail closed on any Jest suite failure', () => {
  assert.match(integrationSuiteRunner, /const failed =[\s\S]*childExitCode !== 0/);
  assert.match(integrationSuiteRunner, /report\.numFailedTests > 0/);
  assert.match(integrationSuiteRunner, /report\.numFailedTestSuites > 0/);
  assert.match(integrationSuiteRunner, /process\.exit\(finalExitCode\)/);
  assert.match(integrationRunner, /process\.exit\(code\)/);
  assert.doesNotMatch(integrationRunner, /process\.exitCode = code/);
});

check('Task 25 runner uses pnpm consistently', () => {
  assert.equal(
    packageJson.scripts['migration:run'],
    'typeorm-ts-node-commonjs migration:run -d src/data-source.ts',
  );
  assert.match(packageJson.scripts['test:task25'], /^pnpm run test:task25:static/);
  assert.doesNotMatch(packageJson.scripts['migration:run'], /\bnpm run/);
  assert.doesNotMatch(packageJson.scripts['test:task25'], /\bnpm run/);
});

check('Windows self-test launches pnpm without shell reparsing', () => {
  assert.match(selfTest, /shell: false/);
  assert.match(selfTest, /process\.env\.npm_execpath/);
  assert.match(selfTest, /command: process\.execPath/);
  assert.match(selfTest, /process\.env\.ComSpec \|\| 'cmd\.exe'/);
  assert.doesNotMatch(selfTest, /shell:\s*process\.platform\s*===\s*'win32'/);
});

check('local Windows mode uses isolated PostgreSQL and non-destructive Redis verification', () => {
  assert.match(localWindowsSelfTest, /TestDatabase = 'redstone_task25_local_test'/);
  assert.match(localWindowsSelfTest, /name does not contain "test"/);
  assert.match(localWindowsSelfTest, /serverMajor -lt \$RequiredPostgresMajor/);
  assert.match(localWindowsSelfTest, /RequireExactPostgresMajor/);
  assert.match(localWindowsSelfTest, /newer than the Task 25 baseline/);
  assert.match(localWindowsSelfTest, /Invoke-PnpmCommand.*migration:run/s);
  assert.match(localWindowsSelfTest, /Invoke-PnpmCommand.*test:task25:native/s);
  assert.match(localWindowsSelfTest, /pnpm-lock\.yaml/);
  assert.match(localWindowsSelfTest, /Invoke-PnpmCommand[\s\S]*@\('import'\)/);
  assert.match(localWindowsSelfTest, /--frozen-lockfile/);
  assert.doesNotMatch(localWindowsSelfTest, /--no-frozen-lockfile/);
  assert.match(localWindowsSelfTest, /check-redis-connection\.mjs/);
  assert.doesNotMatch(redisConnectionCheck, /FLUSHDB|FLUSHALL/i);
  assert.match(redisConnectionCheck, /\['SET', key, expectedValue, 'EX', '30'\]/);
  assert.match(redisConnectionCheck, /\['DEL', key\]/);
});

console.log(`Task 25 production static gate: ${checks.length} checks passed.`);
for (const name of checks) console.log(`  PASS ${name}`);
