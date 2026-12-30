import type { Request } from 'express';

export interface RequestTrace {
  requestId: string;
  userId?: string;
  orderId?: string;
  orderNumber?: string;
  paymentTransactionId?: string;
  provider?: string;
  attemptNumber?: number;
  status?: number | string;
  duration?: number;
  errorCode?: string;
}

export type TraceRequest = Request & {
  requestId?: string;
  user?: { id: string };
  trace?: Omit<RequestTrace, 'requestId'>;
};

export function traceFor(request: TraceRequest): RequestTrace {
  return { requestId: request.requestId ?? 'missing-request-id', userId: request.user?.id, ...request.trace };
}

export function setTrace(request: TraceRequest, values: Omit<RequestTrace, 'requestId' | 'userId'>): void {
  request.trace = { ...request.trace, ...values };
}
