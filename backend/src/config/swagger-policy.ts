import { timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { booleanEnvironmentValue } from './environment';

export function isSwaggerEnabled(
  environment: NodeJS.ProcessEnv = process.env,
): boolean {
  return booleanEnvironmentValue(
    environment.ENABLE_SWAGGER,
    environment.NODE_ENV !== 'production',
  );
}

export function swaggerProtection(
  environment: NodeJS.ProcessEnv = process.env,
): RequestHandler {
  const username = environment.SWAGGER_USERNAME?.trim() ?? '';
  const password = environment.SWAGGER_PASSWORD ?? '';
  const allowedIps = new Set(
    (environment.SWAGGER_ALLOWED_IPS ?? '')
      .split(',')
      .map(normalizeIp)
      .filter(Boolean),
  );

  return (request: Request, response: Response, next: NextFunction): void => {
    if (
      (allowedIps.size > 0 &&
        allowedIps.has(normalizeIp(request.ip ?? ''))) ||
      validBasicAuth(request.header('authorization'), username, password)
    ) {
      next();
      return;
    }
    if (username && password) {
      response.setHeader('WWW-Authenticate', 'Basic realm="Redstone API Docs"');
      response.status(401).send('Authentication required');
      return;
    }
    response.status(403).send('Swagger access denied');
  };
}

function validBasicAuth(
  authorization: string | undefined,
  expectedUsername: string,
  expectedPassword: string,
): boolean {
  if (!expectedUsername || !expectedPassword || !authorization) return false;
  const match = /^Basic\s+([A-Za-z0-9+/=]+)$/i.exec(authorization);
  if (!match) return false;
  let decoded: string;
  try {
    decoded = Buffer.from(match[1], 'base64').toString('utf8');
  } catch {
    return false;
  }
  const separator = decoded.indexOf(':');
  if (separator < 0) return false;
  return (
    equal(decoded.slice(0, separator), expectedUsername) &&
    equal(decoded.slice(separator + 1), expectedPassword)
  );
}

function equal(actual: string, expected: string): boolean {
  const actualBuffer = Buffer.from(actual);
  const expectedBuffer = Buffer.from(expected);
  return (
    actualBuffer.length === expectedBuffer.length &&
    timingSafeEqual(actualBuffer, expectedBuffer)
  );
}

function normalizeIp(value: string): string {
  const normalized = value.trim();
  return normalized.startsWith('::ffff:')
    ? normalized.slice('::ffff:'.length)
    : normalized;
}
