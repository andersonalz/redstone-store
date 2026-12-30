import { Injectable, Logger, NestMiddleware } from '@nestjs/common';
import { traceFor } from './request-context';
import { sanitizeLog } from './safe-log';
import { randomUUID } from 'node:crypto';
import type { NextFunction, Response } from 'express';
import type { TraceRequest } from './request-context';

@Injectable()
export class RequestIdMiddleware implements NestMiddleware {
  private readonly logger = new Logger('HttpRequest');
  use(request: TraceRequest, response: Response, next: NextFunction): void {
    const supplied = request.header('x-request-id');
    request.requestId = supplied && /^[A-Za-z0-9._-]{8,128}$/.test(supplied) ? supplied : randomUUID();
    response.setHeader('X-Request-Id', request.requestId);
    const started = performance.now();
    let logged = false;
    const complete = (aborted: boolean) => {
      if (logged) return;
      logged = true;
      const status = aborted ? 499 : response.statusCode;
      const entry = JSON.stringify(sanitizeLog({ event: 'http.request.completed', method: request.method, path: request.path, ...traceFor(request), status, duration: Math.round(performance.now() - started), aborted }));
      if (status >= 500) this.logger.error(entry);
      else if (status >= 400) this.logger.warn(entry);
      else this.logger.log(entry);
    };
    response.once('finish', () => complete(false));
    response.once('close', () => complete(!response.writableFinished));
    next();
  }
}
