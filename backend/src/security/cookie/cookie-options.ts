import type { CookieOptions } from 'express';

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

type CookieScopeOptions = Pick<
  CookieOptions,
  'secure' | 'sameSite' | 'domain' | 'path' | 'httpOnly'
>;

function sharedCookieScope(): Omit<CookieScopeOptions, 'httpOnly'> {
  return {
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    domain: process.env.COOKIE_DOMAIN?.trim() || undefined,
    path: '/',
  };
}

/** Use this exact scope for both setting and clearing the session cookie. */
export function sessionCookieScopeOptions(): CookieScopeOptions {
  return { ...sharedCookieScope(), httpOnly: true };
}

export function sessionCookieOptions(): CookieOptions {
  return { ...sessionCookieScopeOptions(), maxAge: WEEK_MS };
}

/** Use this exact scope for both setting and clearing the CSRF cookie. */
export function csrfCookieScopeOptions(): CookieScopeOptions {
  return { ...sharedCookieScope(), httpOnly: false };
}

export function csrfCookieOptions(): CookieOptions {
  return { ...csrfCookieScopeOptions(), maxAge: WEEK_MS };
}
