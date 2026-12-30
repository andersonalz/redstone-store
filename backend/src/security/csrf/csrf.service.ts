import { Injectable, UnauthorizedException } from '@nestjs/common';
import { randomBytes, timingSafeEqual } from 'crypto';
import type { Request, Response } from 'express';
import {
  csrfCookieOptions,
  csrfCookieScopeOptions,
} from '../cookie/cookie-options';

export const CSRF_COOKIE_NAME = 'redstone_csrf';
export const CSRF_HEADER_NAME = 'x-csrf-token';

@Injectable()
export class CsrfService {
  issue(response: Response): string {
    const token = randomBytes(32).toString('base64url');
    response.cookie(CSRF_COOKIE_NAME, token, csrfCookieOptions());
    return token;
  }

  tokenFor(request: Request, response: Response): string {
    const existing = request.cookies?.[CSRF_COOKIE_NAME];
    return typeof existing === 'string' && existing.length >= 32
      ? existing
      : this.issue(response);
  }

  clear(response: Response): void {
    response.clearCookie(CSRF_COOKIE_NAME, csrfCookieScopeOptions());
  }

  assertValid(request: Request): void {
    const cookie = request.cookies?.[CSRF_COOKIE_NAME];
    const header = request.header(CSRF_HEADER_NAME);
    if (typeof cookie !== 'string' || typeof header !== 'string' || !sameToken(cookie, header)) {
      throw new UnauthorizedException({ code: 'CSRF_INVALID', error: 'توکن امنیتی درخواست معتبر نیست.' });
    }
  }
}

function sameToken(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}
