import type { INestApplication } from '@nestjs/common';
import request from 'supertest';

const ORIGIN = 'http://store.example.test';

export interface SecurityTokens {
  csrfToken: string;
  csrfCookie: string;
}

export async function issueCsrf(
  app: INestApplication,
): Promise<SecurityTokens> {
  const response = await request(app.getHttpServer())
    .get('/api/security/csrf')
    .expect(200);
  const csrfToken = response.body.token as string;
  return {
    csrfToken,
    csrfCookie: cookieValue(response.headers['set-cookie'], 'redstone_csrf'),
  };
}

export async function login(
  app: INestApplication,
  email: string,
  password: string,
): Promise<SecurityTokens & { sessionCookie: string }> {
  const security = await issueCsrf(app);
  const response = await request(app.getHttpServer())
    .post('/api/auth/login')
    .set('Origin', ORIGIN)
    .set('X-CSRF-Token', security.csrfToken)
    .set('Cookie', security.csrfCookie)
    .send({ email, password })
    .expect(200);
  return {
    ...security,
    sessionCookie: cookieValue(
      response.headers['set-cookie'],
      'redstone_session',
    ),
  };
}

export function authenticatedCookies(tokens: {
  sessionCookie: string;
  csrfCookie: string;
}): string {
  return `${tokens.sessionCookie}; ${tokens.csrfCookie}`;
}

export function cookieValue(
  setCookie: string | string[] | undefined,
  name: string,
): string {
  const values = Array.isArray(setCookie)
    ? setCookie
    : setCookie
      ? [setCookie]
      : [];
  const cookie = values.find((value) => value.startsWith(`${name}=`));
  if (!cookie) {
    throw new Error(`Response did not set ${name}.`);
  }
  return cookie.split(';', 1)[0];
}

export { ORIGIN };
