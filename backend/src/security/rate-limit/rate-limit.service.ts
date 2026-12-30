import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import type { Request, Response } from 'express';

type Rule = { key: string; limit: number; windowMs: number };
type Entry = { count: number; resetAt: number };
type RequestWithUser = Request & { user?: { id?: string } };

@Injectable()
export class RateLimitService {
  private readonly entries = new Map<string, Entry>();
  private checksSinceSweep = 0;

  check(request: Request, response: Response): void {
    const rule = matchRule(request);
    if (!rule) return;
    const now = Date.now();
    this.sweepExpired(now);
    const entries = quoteRateLimitKeys(request).map((actor) => {
      const key = `${rule.key}:${actor}`;
      const existing = this.entries.get(key);
      const entry = !existing || existing.resetAt <= now
        ? { count: 0, resetAt: now + rule.windowMs }
        : existing;
      entry.count += 1;
      this.entries.set(key, entry);
      return entry;
    });
    const entry = entries.reduce((highest, candidate) =>
      candidate.count > highest.count ? candidate : highest,
    );
    response.setHeader('RateLimit-Limit', String(rule.limit));
    response.setHeader('RateLimit-Remaining', String(Math.max(0, rule.limit - entry.count)));
    response.setHeader('RateLimit-Reset', String(Math.ceil(entry.resetAt / 1000)));
    if (entry.count > rule.limit) {
      response.setHeader('Retry-After', String(Math.ceil((entry.resetAt - now) / 1000)));
      throw new HttpException({ code: rule.key === 'checkout-quote' ? 'CHECKOUT_QUOTE_RATE_LIMITED' : 'RATE_LIMITED', error: 'تعداد درخواست‌ها بیش از حد مجاز است. کمی بعد دوباره تلاش کنید.' }, HttpStatus.TOO_MANY_REQUESTS);
    }
  }

  private sweepExpired(now: number): void {
    this.checksSinceSweep += 1;
    if (this.checksSinceSweep < 256 && this.entries.size < 10_000) return;
    this.checksSinceSweep = 0;
    for (const [key, entry] of this.entries) {
      if (entry.resetAt <= now) this.entries.delete(key);
    }
  }
}

function matchRule(request: Request): Rule | null {
  const method = request.method.toUpperCase();
  const path = request.path;
  if (method === 'POST' && path === '/api/auth/login') return rule('login', 5, 15 * 60_000);
  if (method === 'POST' && path === '/api/auth/register') return rule('register', 3, 60 * 60_000);
  if (method === 'POST' && path === '/api/checkout') return rule('checkout', 10, 10 * 60_000);
  if (method === 'POST' && path === '/api/checkout/quote') return rule('checkout-quote', 30, 10 * 60_000);
  if (method === 'POST' && (/^\/api\/payments\/(sep|zarinpal)\/start\//.test(path) || /^\/api\/payments\/orders\/[^/]+\/start$/.test(path))) return rule('payment-start', 8, 10 * 60_000);
  if (method === 'POST' && /^\/api\/payments\/orders\/[^/]+\/retry$/.test(path)) return rule('payment-retry', 5, 10 * 60_000);
  if (method === 'POST' && /^\/api\/support(?:\/|$)/.test(path)) return rule('support-form', 4, 60 * 60_000);
  if (method === 'POST' && path === '/api/newsletter/subscribe') return rule('newsletter', 5, 60 * 60_000);
  if (method === 'POST' && path === '/api/auth/password-reset/request') return rule('password-reset', 3, 60 * 60_000);
  return null;
}

export function quoteRateLimitKeys(request: Request): string[] {
  const keys = [`ip:${request.ip || request.socket.remoteAddress || 'unknown'}`];
  if (request.path !== '/api/checkout/quote') return keys;
  const session = request.headers['x-checkout-session'];
  if (typeof session === 'string' && session.trim()) keys.push(`session:${session.trim().slice(0, 128)}`);
  const userId = (request as RequestWithUser).user?.id;
  if (userId) keys.push(`user:${userId}`);
  return [...new Set(keys)];
}

function rule(key: string, fallbackLimit: number, fallbackWindowMs: number): Rule {
  const name = key.toUpperCase().replace(/-/g, '_');
  const limit = positiveInt(process.env[`RATE_LIMIT_${name}_MAX`], fallbackLimit);
  const windowMs = positiveInt(process.env[`RATE_LIMIT_${name}_WINDOW_MS`], fallbackWindowMs);
  return { key, limit, windowMs };
}

function positiveInt(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
}
