import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { createRequire } from 'node:module';
import { randomBytes, randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { PGlite } from '@electric-sql/pglite';

const require = createRequire(import.meta.url);
const { fromNodeSocket } = require('pg-gateway/node');
const database = new PGlite();
await database.waitReady;
const gateway = createServer(async socket => {
  await fromNodeSocket(socket, {
    auth: { method: 'trust' },
    async onMessage(data, state) {
      if (state.isAuthenticated) return database.execProtocolRaw(data);
    }
  });
});
await new Promise(resolve => gateway.listen(0, '127.0.0.1', resolve));
const dbPort = gateway.address().port;
const apiPort = 3191;
const origin = 'http://localhost:3190';
const base = `http://127.0.0.1:${apiPort}/api/`;
Object.assign(process.env, {
  NODE_ENV: 'test', DATABASE_URL: `postgres://redstone_test:test@127.0.0.1:${dbPort}/redstone_test`,
  DATABASE_SSL: 'false', DATABASE_POOL_MAX: '1', FRONTEND_URL: origin,
  SESSION_SECRET: randomBytes(48).toString('hex'), PORT: String(apiPort),
  ADMIN_BOOTSTRAP_EMAIL: 'admin@redstone.example', ADMIN_BOOTSTRAP_PASSWORD: `Rs9${randomBytes(20).toString('hex')}`,
  ENABLE_SWAGGER: 'false', SEP_ENABLED: 'false', ZARINPAL_ENABLED: 'true',
  ZARINPAL_MERCHANT_ID: randomUUID(), PAYMENT_ENVIRONMENT: 'sandbox', PAYMENT_DEFAULT_GATEWAY: 'zarinpal',
  PAYMENT_CALLBACK_BASE_URL: origin, RESERVATION_EXPIRY_ENABLED: 'false',
  PAYMENT_RECONCILIATION_ENABLED: 'false', PAYMENT_RECONCILIATION_AUTOKICK_ENABLED: 'false',
  OUTBOX_DISPATCH_ENABLED: 'false'
});

let server;
let logs = '';
const sockets = new Set();
gateway.on('connection', socket => { sockets.add(socket); socket.on('close', () => sockets.delete(socket)); });

function client() {
  const cookies = new Map();
  return async function request(path, method = 'GET', body, expected = 200) {
    if (method !== 'GET') await thisRequest('security/csrf');
    return thisRequest(path, method, body, expected);
    async function thisRequest(route, verb = 'GET', payload, status = 200) {
      const response = await fetch(base + route, {
        method: verb,
        headers: {
          Origin: origin, Cookie: [...cookies].map(([key,value]) => `${key}=${value}`).join('; '),
          'Content-Type': 'application/json',
          ...(cookies.has('redstone_csrf') ? { 'X-CSRF-Token': cookies.get('redstone_csrf') } : {})
        },
        body: payload === undefined ? undefined : JSON.stringify(payload)
      });
      for (const value of response.headers.getSetCookie()) {
        const [name, ...rest] = value.split(';')[0].split('=');
        cookies.set(name, rest.join('='));
      }
      const data = await response.json();
      assert.equal(response.status, status, `${verb} ${route}: ${JSON.stringify(data)}`);
      return data;
    }
  };
}

try {
  const dataSource = require('../dist/data-source').default;
  await dataSource.initialize();
  await dataSource.runMigrations();
  await dataSource.destroy();
  console.log('PASS all independent RedStone migrations');
  server = spawn(process.execPath, ['dist/main.js'], { env: process.env, stdio: ['ignore','pipe','pipe'] });
  server.stdout.on('data', chunk => { logs += chunk; });
  server.stderr.on('data', chunk => { logs += chunk; });
  for (let i = 0; i < 60; i++) {
    if (server.exitCode !== null) throw new Error(`API exited during startup: ${logs.slice(-3000)}`);
    try { const response = await fetch(base + 'health/ready'); if (response.ok) break; } catch {}
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  const admin = client();
  const customer = client();
  const guest = client();
  await guest('health/ready');
  await guest('admin/products', 'GET', undefined, 401);
  await admin('auth/login', 'POST', { email: process.env.ADMIN_BOOTSTRAP_EMAIL, password: process.env.ADMIN_BOOTSTRAP_PASSWORD });
  const created = await admin('admin/products', 'POST', {
    slug: 'rs-2000-test', sku: 'RS-2000-TEST', title: 'دستگاه برش سنگ آزمایشی',
    category: 'machines', categoryLabel: 'دستگاه برش سنگ', priceToman: 250000000,
    stock: 2, published: true, difficulty: 'صنعتی', images: ['/images/product/rs-2000-wide.webp']
  }, 201);
  const part = await admin('admin/products', 'POST', {
    slug: 'test-blade', sku: 'RS-BLADE-TEST', title: 'تیغه برش آزمایشی',
    category: 'spare-parts', categoryLabel: 'قطعات یدکی دستگاه', priceToman: 100000,
    stock: 5, published: true, difficulty: 'مصرفی', images: []
  }, 201);
  const products = await guest('catalog/products?category=spare-parts');
  assert.equal(products.products.length, 1);
  assert.equal(products.products[0].priceToman, 100000);
  assert.equal(products.products[0].availableStock, 5);
  const machine = await guest('products/rs-2000-test');
  assert.equal(machine.priceToman, 250000000);
  console.log('PASS admin creates machine and spare part; public prices and stock match');
  const customerData = await customer('auth/register', 'POST', { email: 'customer@redstone.example', password: `Rs9${randomBytes(12).toString('hex')}`, fullName: 'مشتری آزمایشی', phone: '09123456789' });
  await customer('admin/products', 'GET', undefined, 403);
  await customer('account/overview');
  const productId = part.id ?? part.product?.id;
  assert.ok(productId, 'created product id');
  const quote = await customer('checkout/quote', 'POST', { items: [{ productId, quantity: 2 }], shippingMethod: 'post' }, 201);
  assert.equal(quote.subtotalToman, 200000);
  const checkoutInput = {
    acceptedQuoteId: quote.quoteId, acceptedQuoteHash: quote.quoteHash,
    items: [{ productId, quantity: 2 }], shippingMethod: 'post', paymentProvider: 'zarinpal',
    recipient: { firstName: 'مشتری', lastName: 'آزمایشی', phone: '09123456789' },
    address: { province: 'تهران', city: 'تهران', address: 'نشانی آزمایشی کارگاه', postalCode: '1234567890', unit: '' },
    idempotencyKey: randomUUID()
  };
  const order = await customer('checkout', 'POST', checkoutInput, 201);
  const retriedOrder = await customer('checkout', 'POST', checkoutInput, 201);
  assert.equal(order.orderId, retriedOrder.orderId);
  const reservedPart = await guest('products/test-blade');
  assert.equal(reservedPart.availableStock, 3);
  const orderDetails = await admin(`admin/orders/${order.orderId}/details`);
  assert.ok(JSON.stringify(orderDetails).includes(order.orderNumber));
  const machineId = created.id;
  const machineQuote = await customer('checkout/quote', 'POST', {
    items: [{ productId: machineId, quantity: 1 }], shippingMethod: 'post'
  }, 201);
  assert.equal(machineQuote.subtotalToman, 250000000);
  const machineOrder = await customer('checkout', 'POST', {
    ...checkoutInput, acceptedQuoteId: machineQuote.quoteId, acceptedQuoteHash: machineQuote.quoteHash,
    items: [{ productId: machineId, quantity: 1 }], idempotencyKey: randomUUID()
  }, 201);
  assert.ok(BigInt(machineOrder.amountRial) > 2147483647n);
  const reservedMachine = await guest('products/rs-2000-test');
  assert.equal(reservedMachine.availableStock, 1);
  console.log('PASS high-value machine checkout and rial totals above the 32-bit integer range');
  console.log('PASS checkout idempotency, stock reservation and administrator order details');
  await customer('support/contact', 'POST', { name: 'مشتری آزمایشی', phone: '09123456789', subject: 'selection', message: 'درخواست راهنمایی خرید قطعه' }, 201);
  const support = await admin('admin/support');
  assert.ok(JSON.stringify(support).includes('درخواست راهنمایی خرید قطعه'));
  const recipientId = customerData.user.id;
  await admin('admin/support/messages', 'POST', { id: randomUUID(), recipientId, subject: 'راهنمای خرید', body: 'پاسخ مدیر رداستون به مشتری' }, 201);
  const messages = await customer('support/messages');
  assert.ok(JSON.stringify(messages).includes('پاسخ مدیر رداستون'));
  await admin('admin/overview');
  await admin('admin/payments');
  await customer('auth/logout', 'POST', {}, 200);
  await customer('auth/me', 'GET', undefined, 401);
  console.log('PASS registration, authorization, checkout quote, support inbox, admin replies and logout');
} finally {
  if (server && server.exitCode === null) {
    const closed = new Promise(resolve => server.once('exit', resolve));
    server.kill();
    await closed;
  }
  for (const socket of sockets) socket.destroy();
  await new Promise(resolve => gateway.close(resolve));
  await database.close();
}
