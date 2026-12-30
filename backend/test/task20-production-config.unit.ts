import 'reflect-metadata';
import { createHmac } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { ConfigService } from '@nestjs/config';
import type { DataSource, Repository } from 'typeorm';
import { AuthService } from '../src/auth/auth.service';
import { PasswordResetDeliveryService } from '../src/auth/password-reset-delivery.service';
import { sanitizeLog } from '../src/common/logging/safe-log';
import { databaseSslOptions } from '../src/config/database';
import {
  ConfigurationValidationError,
  validateEnvironment,
} from '../src/config/environment';
import {
  isSwaggerEnabled,
  swaggerProtection,
} from '../src/config/swagger-policy';
import { PasswordResetToken, Session, User } from '../src/entities/entities';

function productionEnvironment(): Record<string, string> {
  return {
    NODE_ENV: 'production',
    PORT: '3001',
    DATABASE_URL:
      'postgres://redstone:strong-password@postgres.internal:5432/redstone',
    DATABASE_SSL: 'true',
    DATABASE_SSL_REJECT_UNAUTHORIZED: 'true',
    FRONTEND_URL: 'https://store.example.com',
    SESSION_SECRET: 'a-unique-production-session-secret-with-48-characters',
    SEP_ENABLED: 'false',
    KAVENEGAR_ENABLED: 'false',
    GOOGLE_AUTH_ENABLED: 'false',
  };
}

test('production startup validation fails closed without core secrets or secure database TLS', () => {
  const environment = productionEnvironment();
  delete environment.SESSION_SECRET;
  environment.DATABASE_SSL_REJECT_UNAUTHORIZED = 'false';

  assert.throws(
    () => validateEnvironment(environment),
    (error: unknown) => {
      assert.ok(error instanceof ConfigurationValidationError);
      assert.match(error.message, /SESSION_SECRET is required/);
      assert.match(
        error.message,
        /DATABASE_SSL_REJECT_UNAUTHORIZED must be true/,
      );
      assert.doesNotMatch(error.message, /strong-password/);
      return true;
    },
  );
});

test('enabled integrations require their complete environment-only credentials', () => {
  const environment = {
    ...productionEnvironment(),
    SEP_ENABLED: 'true',
    PAYMENT_CALLBACK_BASE_URL: 'https://api.example.com',
    SEP_TERMINAL_ID: '12345678',
    KAVENEGAR_ENABLED: 'true',
    GOOGLE_AUTH_ENABLED: 'true',
    GOOGLE_CLIENT_ID: 'client-id',
  };

  assert.throws(
    () => validateEnvironment(environment),
    (error: unknown) => {
      assert.ok(error instanceof ConfigurationValidationError);
      for (const name of [
        'SEP_MERCHANT_ID',
        'SEP_USERNAME',
        'SEP_PASSWORD',
        'KAVENEGAR_API_KEY',
        'GOOGLE_CLIENT_SECRET',
      ]) {
        assert.match(error.message, new RegExp(`${name} is required`));
      }
      return true;
    },
  );
});

test('Swagger is disabled by default in production and protected when explicitly enabled', () => {
  assert.equal(
    isSwaggerEnabled({ NODE_ENV: 'production' } as NodeJS.ProcessEnv),
    false,
  );
  assert.equal(
    isSwaggerEnabled({
      NODE_ENV: 'production',
      ENABLE_SWAGGER: 'true',
    } as NodeJS.ProcessEnv),
    true,
  );

  assert.throws(
    () =>
      validateEnvironment({
        ...productionEnvironment(),
        ENABLE_SWAGGER: 'true',
      }),
    /production Swagger requires Basic Auth or SWAGGER_ALLOWED_IPS/,
  );

  assert.doesNotThrow(() =>
    validateEnvironment({
      ...productionEnvironment(),
      ENABLE_SWAGGER: 'true',
      SWAGGER_USERNAME: 'docs-admin',
      SWAGGER_PASSWORD: 'a-long-docs-password',
    }),
  );

  const middleware = swaggerProtection({
    SWAGGER_USERNAME: 'docs-admin',
    SWAGGER_PASSWORD: 'a-long-docs-password',
  } as NodeJS.ProcessEnv);
  let nextCalls = 0;
  const response = {
    setHeader() {
      return this;
    },
    statusCode: 200,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    send() {
      return this;
    },
  };
  middleware(
    {
      ip: '203.0.113.10',
      header: () =>
        `Basic ${Buffer.from('docs-admin:a-long-docs-password').toString(
          'base64',
        )}`,
    } as never,
    response as never,
    () => {
      nextCalls += 1;
    },
  );
  assert.equal(nextCalls, 1);
});

test('database TLS options are explicit and reject untrusted certificates by default', () => {
  assert.deepEqual(
    databaseSslOptions({
      NODE_ENV: 'production',
      DATABASE_SSL: 'true',
      DATABASE_SSL_REJECT_UNAUTHORIZED: 'true',
    } as NodeJS.ProcessEnv),
    { rejectUnauthorized: true },
  );
  assert.equal(
    databaseSslOptions({
      NODE_ENV: 'development',
      DATABASE_SSL: 'false',
    } as NodeJS.ProcessEnv),
    false,
  );
});

test('production permits plaintext PostgreSQL only on an explicitly trusted private service network', () => {
  assert.throws(
    () =>
      validateEnvironment({
        ...productionEnvironment(),
        DATABASE_SSL: 'false',
      }),
    /DATABASE_SSL must be true in production unless DATABASE_PRIVATE_NETWORK=true/,
  );

  assert.throws(
    () =>
      validateEnvironment({
        ...productionEnvironment(),
        DATABASE_URL:
          'postgres://redstone:strong-password@db.example.com:5432/redstone',
        DATABASE_SSL: 'false',
        DATABASE_PRIVATE_NETWORK: 'true',
      }),
    /single-label private service hostname/,
  );

  const validated = validateEnvironment({
    ...productionEnvironment(),
    DATABASE_URL: 'postgres://redstone:strong-password@postgres:5432/redstone',
    DATABASE_SSL: 'false',
    DATABASE_PRIVATE_NETWORK: 'true',
  });
  assert.equal(validated.DATABASE_SSL, 'false');
  assert.equal(validated.DATABASE_PRIVATE_NETWORK, 'true');
});

test('secret redaction covers nested credentials, headers, cookies, CSRF and gateway tokens', () => {
  const previous = process.env.SEP_PASSWORD;
  process.env.SEP_PASSWORD = 'sep-password-from-environment';
  try {
    const sanitized = sanitizeLog({
      password: 'customer-password',
      headers: {
        authorization: 'Bearer access-token',
        cookie: 'redstone_session=session-cookie; redstone_csrf=csrf-cookie',
        safe: 'application/json',
      },
      sep: {
        sep_username: 'merchant-user',
        message: 'provider rejected sep-password-from-environment',
      },
      gatewayToken: 'bank-token',
      csrfToken: 'csrf-token',
      safe: { orderNumber: 'ARV-1001', amountRial: '100000' },
    });

    assert.deepEqual(sanitized, {
      password: '[REDACTED]',
      headers: {
        authorization: '[REDACTED]',
        cookie: '[REDACTED]',
        safe: 'application/json',
      },
      sep: {
        sep_username: '[REDACTED]',
        message: 'provider rejected [REDACTED]',
      },
      gatewayToken: '[REDACTED]',
      csrfToken: '[REDACTED]',
      safe: { orderNumber: 'ARV-1001', amountRial: '100000' },
    });
  } finally {
    if (previous === undefined) delete process.env.SEP_PASSWORD;
    else process.env.SEP_PASSWORD = previous;
  }
});

test('session tokens are persisted only as a SESSION_SECRET keyed HMAC digest', async () => {
  let persisted: Partial<Session> | undefined;
  const sessions = {
    save: async (value: Partial<Session>) => {
      persisted = value;
      return value;
    },
  } as unknown as Repository<Session>;
  const secret = 'task-20-session-secret-with-at-least-32-characters';
  const service = new AuthService(
    {} as Repository<User>,
    sessions,
    {} as Repository<PasswordResetToken>,
    {} as DataSource,
    {} as PasswordResetDeliveryService,
    {
      get: (name: string) => (name === 'SESSION_SECRET' ? secret : undefined),
    } as ConfigService,
  );

  const token = await service.issueSession('user-1');

  assert.equal(
    persisted?.tokenHash,
    createHmac('sha256', secret).update(token).digest('hex'),
  );
  assert.notEqual(persisted?.tokenHash, token);
});

test('Admin OpenAPI exposes integration status but no credential write operation', async () => {
  const contract = JSON.parse(
    await readFile(resolve(process.cwd(), 'openapi.json'), 'utf8'),
  ) as {
    paths: Record<string, { get?: unknown; patch?: unknown }>;
  };
  assert.ok(contract.paths['/api/admin/integrations']?.get);
  assert.equal(contract.paths['/api/admin/integrations']?.patch, undefined);
});
