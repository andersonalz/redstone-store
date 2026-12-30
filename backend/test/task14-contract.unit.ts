import 'reflect-metadata';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import type { DataSource, EntityManager, Repository } from 'typeorm';
import { AuthController } from '../src/auth/auth.controller';
import { AuthService } from '../src/auth/auth.service';
import { PasswordResetDeliveryService } from '../src/auth/password-reset-delivery.service';
import {
  Order,
  PaymentTransaction,
  Session,
  PasswordResetToken,
  SiteSetting,
  User,
} from '../src/entities/entities';
import { OrdersService } from '../src/orders/orders.service';
import { InventoryReservationService } from '../src/orders/inventory-reservation.service';
import { CouponReservationService } from '../src/orders/coupon-reservation.service';
import type { ReturnManagementService } from '../src/returns/return-management.service';
import {
  sessionCookieOptions,
  sessionCookieScopeOptions,
} from '../src/security/cookie/cookie-options';
import { CsrfService } from '../src/security/csrf/csrf.service';
import { OriginService } from '../src/security/origin/origin.service';
import { RateLimitService } from '../src/security/rate-limit/rate-limit.service';
import { SecurityMiddleware } from '../src/security/security.middleware';
import {
  createAdmin,
  validateAdminPassword,
} from '../src/scripts/create-admin';

function securityResponse() {
  return {
    cookie() {
      return this;
    },
    clearCookie() {
      return this;
    },
    setHeader() {
      return this;
    },
  };
}

function securityRequest(token?: string) {
  return {
    path: '/api/auth/login',
    method: 'POST',
    ip: '203.0.113.15',
    socket: { remoteAddress: '203.0.113.15' },
    cookies: token ? { redstone_csrf: token } : {},
    header(name: string) {
      if (name.toLowerCase() === 'origin') return 'https://store.example.com';
      if (name.toLowerCase() === 'x-csrf-token') return token;
      return undefined;
    },
  };
}

test('shipping methods use the same persisted prices as checkout quotes', async () => {
  const settings = [
    { key: 'shipping_post_toman', value: '135000' },
    { key: 'shipping_tipax_toman', value: '180000' },
  ] as SiteSetting[];
  const dataSource = {
    manager: {
      getRepository(entity: unknown) {
        assert.equal(entity, SiteSetting);
        return { find: async () => settings };
      },
    },
  } as unknown as DataSource;
  const service = new OrdersService(
    dataSource,
    new InventoryReservationService(),
    new CouponReservationService(),
    {} as Repository<Order>,
    {} as Repository<PaymentTransaction>,
    {} as ReturnManagementService,
  );

  const response = await service.getShippingMethods();

  assert.deepEqual(
    response.methods.map(({ id, priceToman, enabled }) => ({
      id,
      priceToman,
      enabled,
    })),
    [
      { id: 'post', priceToman: 135000, enabled: true },
      { id: 'tipax', priceToman: 180000, enabled: true },
    ],
  );
});

test('checkout quote rejects a backend-disabled shipping method', async () => {
  const settings = [
    { key: 'shipping_post_enabled', value: 'true' },
    { key: 'shipping_tipax_enabled', value: 'false' },
  ] as SiteSetting[];
  const dataSource = {
    manager: {
      getRepository() {
        return { find: async () => settings };
      },
    },
    transaction: async <T>(
      work: (manager: EntityManager) => Promise<T>,
    ) => work((dataSource as DataSource).manager),
  } as unknown as DataSource;
  const inventory = {
    loadPricedLines: async () => [{ lineTotalToman: 1_000_000 }],
  } as unknown as InventoryReservationService;
  const service = new OrdersService(
    dataSource,
    inventory,
    new CouponReservationService(),
    {} as Repository<Order>,
    {} as Repository<PaymentTransaction>,
    {} as ReturnManagementService,
  );

  await assert.rejects(
    service.quote({
      items: [{ productId: 1, quantity: 1 }],
      shippingMethod: 'tipax',
    }),
    (error: unknown) => {
      if (!(error instanceof Error) || !('getResponse' in error)) return false;
      const response = (error as { getResponse(): unknown }).getResponse();
      return (
        typeof response === 'object' &&
        response !== null &&
        (response as { code?: string }).code ===
          'SHIPPING_METHOD_UNAVAILABLE'
      );
    },
  );
});

test('exported OpenAPI contract includes CSRF and shipping schemas', async () => {
  const contract = JSON.parse(
    await readFile(resolve(process.cwd(), 'openapi.json'), 'utf8'),
  ) as {
    paths: Record<string, unknown>;
    components: {
      schemas: Record<string, unknown>;
      securitySchemes: Record<string, unknown>;
    };
  };

  assert.ok(contract.paths['/api/security/csrf']);
  assert.ok(contract.paths['/api/checkout/shipping-methods']);
  assert.ok(contract.components.schemas.CsrfTokenResponseDto);
  assert.ok(contract.components.schemas.ShippingMethodsResponseDto);
  assert.ok(contract.components.securitySchemes.csrf);
});

test('login is accepted with matching CSRF cookie/header and rejected without them', () => {
  process.env.FRONTEND_URL = 'https://store.example.com';
  const csrf = new CsrfService();
  const middleware = new SecurityMiddleware(
    csrf,
    new OriginService(),
    new RateLimitService(),
  );
  const token = csrf.issue(securityResponse() as never);

  let validError: unknown;
  middleware.use(
    securityRequest(token) as never,
    securityResponse() as never,
    (error?: unknown) => {
      validError = error;
    },
  );
  assert.equal(validError, undefined);

  let missingError: unknown;
  middleware.use(
    securityRequest() as never,
    securityResponse() as never,
    (error?: unknown) => {
      missingError = error;
    },
  );
  assert.ok(missingError);
});

test('register without phone creates an email-only identity query', async () => {
  let capturedWhere: unknown;
  const users = {
    exists: async (options: { where: unknown }) => {
      capturedWhere = options.where;
      return false;
    },
    create: (value: Partial<User>) => ({
      id: '00000000-0000-4000-8000-000000000001',
      status: 'active',
      ...value,
    }),
    save: async (value: User) => value,
  } as unknown as Repository<User>;
  const service = new AuthService(
    users,
    {} as Repository<Session>,
    {} as Repository<PasswordResetToken>,
    {} as DataSource,
    {} as PasswordResetDeliveryService,
  );

  const user = await service.register({
    email: '  Customer@Example.com ',
    fullName: 'Customer',
    password: 'Password123',
  });

  assert.deepEqual(capturedWhere, [{ email: 'customer@example.com' }]);
  assert.equal(user.phone, null);
});

test('logout clears the real session cookie with its login scope and COOKIE_DOMAIN', async () => {
  process.env.COOKIE_DOMAIN = '.example.com';
  process.env.NODE_ENV = 'production';
  const cleared: Array<{ name: string; options: unknown }> = [];
  const response = {
    clearCookie(name: string, options: unknown) {
      cleared.push({ name, options });
      return this;
    },
  };
  const auth = {
    revoke: async () => undefined,
  } as unknown as AuthService;
  const controller = new AuthController(auth, new CsrfService());

  await controller.logout(
    { cookies: { redstone_session: 'session-token' } } as never,
    response as never,
  );

  const sessionClear = cleared.find(
    (cookie) => cookie.name === 'redstone_session',
  );
  assert.ok(sessionClear);
  assert.deepEqual(sessionClear.options, sessionCookieScopeOptions());
  assert.equal(sessionCookieOptions().domain, '.example.com');
  assert.equal(
    (sessionClear.options as { httpOnly?: boolean }).httpOnly,
    sessionCookieOptions().httpOnly,
  );
  assert.equal(
    'maxAge' in (sessionClear.options as Record<string, unknown>),
    false,
  );
});

test('public admin setup routes are absent from the exported contract', async () => {
  const contract = JSON.parse(
    await readFile(resolve(process.cwd(), 'openapi.json'), 'utf8'),
  ) as { paths: Record<string, unknown> };
  assert.equal(contract.paths['/api/auth/admin-setup'], undefined);
});

test('admin CLI validates strong passwords and rejects duplicate email', async () => {
  assert.equal(validateAdminPassword('short').length > 0, true);
  assert.deepEqual(validateAdminPassword('StrongAdmin123'), []);

  let saveCalled = false;
  const connection = {
    transaction: async (work: (manager: unknown) => Promise<unknown>) =>
      work({
        findOne: async () => ({ id: 'existing-user' }),
        create: () => ({}),
        save: async () => {
          saveCalled = true;
          return {};
        },
      }),
  } as unknown as DataSource;

  await assert.rejects(
    createAdmin(connection, {
      email: 'admin@example.com',
      fullName: 'Admin',
      password: 'StrongAdmin123',
    }),
    /از قبل وجود دارد/,
  );
  assert.equal(saveCalled, false);
});
