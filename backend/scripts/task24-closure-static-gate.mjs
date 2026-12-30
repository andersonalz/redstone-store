import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const read = (relative) => readFileSync(resolve(root, relative), 'utf8');
const checks = [];
const check = (name, fn) => { fn(); checks.push(name); };

const canonical = read('src/orders/checkout-canonical.ts');
const orders = read('src/orders/orders.service.ts');
const quoteService = read('src/orders/checkout-quote.service.ts');
const entities = read('src/entities/entities.ts');
const migration = read('src/migrations/1722200000019-commerce-core-closure.ts');
const migrations = read('src/migrations/index.ts');
const integration = read('test/integration/checkout.integration.spec.ts');
const workflow = read('../.github/workflows/production-v1.yml');
const openapi = JSON.parse(read('openapi.json'));

check('canonical algorithm has an explicit persisted version without changing v1 digest', () => {
  assert.match(canonical, /CHECKOUT_CANONICAL_VERSION\s*=\s*1/);
  assert.match(canonical, /canonicalVersion: typeof CHECKOUT_CANONICAL_VERSION/);
  assert.match(canonical, /const \{ canonicalVersion: _version, \.\.\.versionOnePayload \}/);
  assert.match(canonical, /sha256\(stableJson\(versionOnePayload\)\)/);
  assert.match(canonical, /checkoutQuoteRequestHash/);
  assert.match(orders, /checkoutQuoteRequestHash\(requestSnapshot\)/);
});

check('quote, order and idempotency records persist canonical version', () => {
  assert.match(entities, /checkout_canonical_version/);
  assert.equal((entities.match(/canonical_version/g) ?? []).length >= 2, true);
  assert.match(orders, /canonicalVersion: CHECKOUT_CANONICAL_VERSION/);
  assert.match(orders, /checkoutCanonicalVersion: CHECKOUT_CANONICAL_VERSION/);
  assert.match(quoteService, /canonicalVersion: CHECKOUT_CANONICAL_VERSION/);
});

check('idempotency keeps payload-bound conflict and exact committed snapshot replay', () => {
  assert.match(orders, /IDEMPOTENCY_KEY_PAYLOAD_MISMATCH/);
  assert.match(orders, /record\.responseSnapshot as CheckoutResponseDto/);
  assert.match(orders, /record\.canonicalVersion !== CHECKOUT_CANONICAL_VERSION/);
  assert.match(integration, /concurrent Same Key with different payload/);
  assert.match(integration, /response lost after commit replays byte-for-byte/);
});

check('database closes hash, status and atomic-result invariants', () => {
  for (const token of [
    'chk_orders_checkout_request_hash_format',
    'chk_checkout_quotes_quote_hash_format',
    'chk_checkout_idempotency_request_hash_format',
    'chk_checkout_idempotency_status_code',
    'chk_checkout_idempotency_result_atomic',
    'trg_orders_checkout_canonical_version_immutable',
    'ORDER_SNAPSHOT_IMMUTABLE',
  ]) assert.match(migration, new RegExp(token));
  assert.match(migration, /NOT VALID/);
  assert.match(migration, /VALIDATE CONSTRAINT/);
  assert.match(migration, /IF NOT EXISTS/);
});

check('release migration chain and workflow target closure migration', () => {
  assert.match(migrations, /CommerceCoreClosure1722200000019/);
  assert.match(migrations, /PaymentOrchestratorClosure1722200000020/);
  assert.match(migrations, /LATEST_MIGRATION_TIMESTAMP = 1722200000020/);
  assert.match(workflow, /LATEST_MIGRATION:\s*["']1722200000020["']/);
  assert.match(workflow, /PREVIOUS_MIGRATION:\s*["']1722200000019["']/);
});

check('OpenAPI exposes version metadata without making old committed responses invalid', () => {
  const quote = openapi.components.schemas.CheckoutQuoteDto;
  const checkout = openapi.components.schemas.CheckoutResponseDto;
  assert.ok(quote.properties.canonicalVersion);
  assert.ok(quote.required.includes('canonicalVersion'));
  assert.ok(checkout.properties.checkoutCanonicalVersion);
  assert.ok(!checkout.required.includes('checkoutCanonicalVersion'));
});

console.log(`Task 24 closure static gate: ${checks.length} checks passed.`);
for (const name of checks) console.log(`  PASS ${name}`);
