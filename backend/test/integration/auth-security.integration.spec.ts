import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import {
  seedUser,
  User,
} from '../fixtures/core.fixture';
import { createIntegrationApplication } from '../helpers/application';
import { resetIntegrationDatabase } from '../helpers/database';
import {
  authenticatedCookies,
  issueCsrf,
  login,
  ORIGIN,
} from '../helpers/http';

describe('P0 Auth and Security with PostgreSQL', () => {
  let app: INestApplication;
  let dataSource: DataSource;

  beforeAll(async () => {
    app = await createIntegrationApplication();
    dataSource = app.get(DataSource);
  });

  beforeEach(async () => {
    process.env.COOKIE_DOMAIN = '';
    await resetIntegrationDatabase(dataSource);
  });

  afterAll(async () => {
    await app.close();
  });

  test('Login with CSRF creates a persisted HMAC session', async () => {
    const user = await seedUser(dataSource, {
      email: 'login@example.test',
    });
    const csrf = await issueCsrf(app);

    const response = await request(app.getHttpServer())
      .post('/api/auth/login')
      .set('Origin', ORIGIN)
      .set('X-CSRF-Token', csrf.csrfToken)
      .set('Cookie', csrf.csrfCookie)
      .send({ email: user.email, password: 'Password123' })
      .expect(200);

    expect(response.body.user.email).toBe(user.email);
    expect(response.headers['set-cookie']).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/^redstone_session=/),
      ]),
    );
    const rows = (await dataSource.query(
      'SELECT token_hash FROM sessions',
    )) as Array<{ token_hash: string }>;
    expect(rows).toHaveLength(1);
    expect(rows[0].token_hash).toMatch(/^[a-f0-9]{64}$/);
  });

  test('Login without CSRF is rejected before credentials are processed', async () => {
    const user = await seedUser(dataSource, {
      email: 'no-csrf@example.test',
    });

    const response = await request(app.getHttpServer())
      .post('/api/auth/login')
      .set('Origin', ORIGIN)
      .send({ email: user.email, password: 'Password123' })
      .expect(401);

    expect(response.body.code).toBe('CSRF_INVALID');
    expect(await sessionCount(dataSource)).toBe(0);
  });

  test('Register without Phone persists an email-only identity', async () => {
    const csrf = await issueCsrf(app);

    await request(app.getHttpServer())
      .post('/api/auth/register')
      .set('Origin', ORIGIN)
      .set('X-CSRF-Token', csrf.csrfToken)
      .set('Cookie', csrf.csrfCookie)
      .send({
        email: 'email-only@example.test',
        fullName: 'Email Only',
        password: 'Password123',
      })
      .expect(200);

    const saved = await dataSource.getRepository(User).findOneByOrFail({
      email: 'email-only@example.test',
    });
    expect(saved.phone).toBeNull();
  });

  test('Logout clears a Domain Cookie with the login scope and revokes it', async () => {
    const user = await seedUser(dataSource, {
      email: 'logout@example.test',
    });
    const tokens = await login(app, user.email, 'Password123');
    process.env.COOKIE_DOMAIN = '.example.test';

    const response = await request(app.getHttpServer())
      .post('/api/auth/logout')
      .set('Origin', ORIGIN)
      .set('X-CSRF-Token', tokens.csrfToken)
      .set('Cookie', authenticatedCookies(tokens))
      .expect(200);

    expect(response.body).toEqual({ ok: true });
    expect(response.headers['set-cookie']).toEqual(
      expect.arrayContaining([
        expect.stringMatching(
          /^redstone_session=;.*Domain=\.example\.test;.*Path=\/.*HttpOnly/i,
        ),
      ]),
    );
    expect(await sessionCount(dataSource)).toBe(0);
  });

  test('A customer cannot access Admin endpoints', async () => {
    const user = await seedUser(dataSource, {
      email: 'customer-admin@example.test',
    });
    const tokens = await login(app, user.email, 'Password123');

    const response = await request(app.getHttpServer())
      .get('/api/admin/overview')
      .set('Cookie', tokens.sessionCookie)
      .expect(403);

    expect(response.body.code).toBe('FORBIDDEN');
  });
});

async function sessionCount(dataSource: DataSource): Promise<number> {
  const rows = (await dataSource.query(
    'SELECT COUNT(*)::integer AS count FROM sessions',
  )) as Array<{ count: number }>;
  return rows[0]?.count ?? 0;
}
