import { CallHandler, ExecutionContext, Injectable, Logger, NestInterceptor } from '@nestjs/common';
import { Observable, catchError, finalize, throwError } from 'rxjs';
import type { Response } from 'express';
import { sanitizeLog } from '../logging/safe-log';
import { traceFor, type TraceRequest } from '../logging/request-context';

@Injectable()
export class HttpLoggingInterceptor implements NestInterceptor {
  private readonly logger = new Logger('HttpRequest');

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = context.switchToHttp().getRequest<TraceRequest>();
    const response = context.switchToHttp().getResponse<Response>();
    const startedAt = performance.now();
    let errorCode: string | undefined;
    return next.handle().pipe(
      catchError((error: unknown) => {
        const payload = error && typeof error === 'object' ? (error as { response?: unknown }).response : undefined;
        errorCode = typeof payload === 'object' && payload && 'code' in payload ? String((payload as { code?: unknown }).code ?? '') || undefined : undefined;
        return throwError(() => error);
      }),
      finalize(() => {
        const trace = { ...traceFor(request), status: response.statusCode, duration: Math.round(performance.now() - startedAt), ...(errorCode ? { errorCode } : {}) };
        this.logger.log(JSON.stringify(sanitizeLog({ method: request.method, path: request.path, ...trace })));
      }),
    );
  }
}
