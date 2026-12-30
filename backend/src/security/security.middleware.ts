import { Injectable, NestMiddleware } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { CsrfService } from './csrf/csrf.service';
import { OriginService } from './origin/origin.service';
import { RateLimitService } from './rate-limit/rate-limit.service';
import { isSepPaymentCallbackRequest } from './payment-callback-path';

@Injectable()
export class SecurityMiddleware implements NestMiddleware {
  constructor(
    private readonly csrf: CsrfService,
    private readonly origin: OriginService,
    private readonly rateLimit: RateLimitService,
  ) {}

  use(request: Request, response: Response, next: NextFunction): void {
    if (!isUnsafe(request.method) || isSepPaymentCallbackRequest(request)) return next();
    try {
      this.rateLimit.check(request, response);
      this.origin.assertAllowed(request);
      this.csrf.assertValid(request);
      next();
    } catch (error) {
      next(error);
    }
  }
}

function isUnsafe(method: string): boolean {
  return ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method.toUpperCase());
}
