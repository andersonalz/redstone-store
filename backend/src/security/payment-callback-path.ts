import type { Request } from 'express';

const SEP_CALLBACK_PATHS = new Set([
  '/api/payments/sep/callback',
  '/payments/sep/callback',
]);

type CallbackPathRequest = Pick<Request, 'originalUrl' | 'url' | 'path'>;

export function requestPathForSecurity(
  request: CallbackPathRequest,
): string {
  const source = request.originalUrl || request.url || request.path || '/';
  const withoutQuery = source.split('?', 1)[0] || '/';
  const normalized = withoutQuery.length > 1
    ? withoutQuery.replace(/\/+$/, '')
    : withoutQuery;
  return normalized || '/';
}

export function isSepPaymentCallbackRequest(
  request: CallbackPathRequest,
): boolean {
  return SEP_CALLBACK_PATHS.has(requestPathForSecurity(request));
}