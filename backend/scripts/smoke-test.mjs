const apiBase = normalizeBase(
  process.env.SMOKE_API_BASE_URL ?? process.env.SMOKE_BASE_URL,
);
const origin = process.env.SMOKE_ORIGIN ?? new URL(apiBase).origin;
const expectedPaymentEnvironment =
  process.env.SMOKE_EXPECT_PAYMENT_ENVIRONMENT ?? 'sandbox';
const requireAuth = process.env.SMOKE_REQUIRE_AUTH === 'true';
const jar = new CookieJar();

if (process.env.SMOKE_REQUIRE_HTTPS === 'true' && !apiBase.startsWith('https://')) {
  throw new Error('SMOKE_API_BASE_URL must use HTTPS.');
}

const live = await request('/api/health/live');
assert(live.status === 200 && live.body?.status === 'ok', 'Liveness check failed.');
const ready = await request('/api/health/ready');
assert(
  ready.status === 200 && ready.body?.status === 'ok' && ready.body?.database === 'up',
  'Readiness check failed.',
);
const products = await request('/api/products');
assert(products.status === 200 && Array.isArray(products.body?.products), 'Products check failed.');
assert(products.body.products.length > 0, 'At least one published product is required.');
const paymentConfig = await request('/api/payments/config');
const sep = paymentConfig.body?.gateways?.find((gateway) => gateway.id === 'sep');
assert(paymentConfig.status === 200 && sep?.enabled === true, 'SEP is not enabled.');
assert(
  sep.environment === expectedPaymentEnvironment,
  `SEP environment must be ${expectedPaymentEnvironment}.`,
);
const shipping = await request('/api/checkout/shipping-methods');
const shippingMethod = shipping.body?.methods?.find((method) => method.enabled);
assert(shipping.status === 200 && shippingMethod, 'No enabled shipping method is available.');

const csrf = await request('/api/security/csrf');
assert(csrf.status === 200 && typeof csrf.body?.token === 'string', 'CSRF token check failed.');
const quote = await request('/api/checkout/quote', {
  method: 'POST',
  csrfToken: csrf.body.token,
  body: {
    items: [{ productId: products.body.products[0].id, quantity: 1 }],
    shippingMethod: shippingMethod.id,
  },
});
assert(quote.status === 201 || quote.status === 200, 'Quote check failed.');
assert(Number(quote.body?.totalToman) > 0, 'Quote total is invalid.');

if (requireAuth) {
  await login(
    required('SMOKE_TEST_EMAIL'),
    required('SMOKE_TEST_PASSWORD'),
  );
  const me = await request('/api/auth/me');
  assert(me.status === 200 && me.body?.user, 'Authenticated user check failed.');
  const orders = await request('/api/orders');
  assert(orders.status === 200 && Array.isArray(orders.body), 'Account orders check failed.');
}

if (process.env.SMOKE_ADMIN_EMAIL) {
  jar.clear();
  await login(
    process.env.SMOKE_ADMIN_EMAIL,
    required('SMOKE_ADMIN_PASSWORD'),
  );
  const overview = await request('/api/admin/overview');
  assert(overview.status === 200, 'Admin overview check failed.');
}

process.stdout.write(
  `${JSON.stringify({
    event: 'release.smoke.passed',
    checks: [
      'health.live',
      'health.ready',
      'products',
      'payments.config',
      'shipping.methods',
      'csrf',
      'quote',
      ...(requireAuth ? ['login', 'account.orders'] : []),
      ...(process.env.SMOKE_ADMIN_EMAIL ? ['admin.overview'] : []),
    ],
  })}\n`,
);

async function login(email, password) {
  const token = await request('/api/security/csrf');
  const response = await request('/api/auth/login', {
    method: 'POST',
    csrfToken: token.body?.token,
    body: { email, password },
  });
  assert(response.status === 200 && response.body?.user, 'Login smoke check failed.');
}

async function request(path, options = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  const headers = new Headers({ Accept: 'application/json' });
  const cookie = jar.header();
  if (cookie) headers.set('Cookie', cookie);
  if (options.body !== undefined) headers.set('Content-Type', 'application/json');
  if (options.csrfToken) headers.set('X-CSRF-Token', options.csrfToken);
  if (options.method && !['GET', 'HEAD'].includes(options.method)) {
    headers.set('Origin', origin);
  }
  try {
    const response = await fetch(`${apiBase}${path}`, {
      method: options.method ?? 'GET',
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      redirect: 'manual',
      signal: controller.signal,
    });
    jar.capture(response.headers);
    const body = await response.json().catch(() => null);
    if (response.status >= 500) {
      throw new Error(`${path} returned ${response.status}.`);
    }
    return { status: response.status, body };
  } finally {
    clearTimeout(timer);
  }
}

class CookieJar {
  #cookies = new Map();

  capture(headers) {
    const values = typeof headers.getSetCookie === 'function'
      ? headers.getSetCookie()
      : [headers.get('set-cookie')].filter(Boolean);
    for (const value of values) {
      const [pair] = value.split(';', 1);
      const separator = pair.indexOf('=');
      if (separator < 1) continue;
      const name = pair.slice(0, separator);
      const cookieValue = pair.slice(separator + 1);
      if (cookieValue) this.#cookies.set(name, cookieValue);
      else this.#cookies.delete(name);
    }
  }

  header() {
    return [...this.#cookies].map(([name, value]) => `${name}=${value}`).join('; ');
  }

  clear() {
    this.#cookies.clear();
  }
}

function normalizeBase(value) {
  if (!value?.trim()) throw new Error('SMOKE_API_BASE_URL is required.');
  const parsed = new URL(value);
  return parsed.toString().replace(/\/$/, '').replace(/\/api$/, '');
}

function required(name) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is required.`);
  return value;
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}
