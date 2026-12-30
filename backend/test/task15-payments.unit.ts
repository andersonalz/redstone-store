import 'reflect-metadata';
import { strict as assert } from 'node:assert';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import type { AddressInfo } from 'node:net';
import { resolve } from 'node:path';
import type { DataSource, EntityManager } from 'typeorm';
import { InventoryReservationStatus } from '../src/common/enums/inventory-reservation-status.enum';
import { OrderStatus } from '../src/common/enums/order-status.enum';
import { PaymentAttemptStatus } from '../src/common/enums/payment-attempt-status.enum';
import { PaymentIntentStatus } from '../src/common/enums/payment-intent-status.enum';
import { OrderPaymentStatus } from '../src/common/enums/payment-status.enum';
import { Order, PaymentIntent, PaymentTransaction } from '../src/entities/entities';
import {
  PaymentCallbackSnapshot,
  PaymentAttemptService,
} from '../src/payments/payment-attempt.service';
import {
  PaymentFinalizationService,
  PaymentVerificationError,
  validateSepFinalization,
} from '../src/payments/payment-finalization.service';
import {
  PaymentsService,
  RawSepCallbackPayload,
  normalizeSepCallback,
} from '../src/payments/payments.service';
import { SepClient } from '../src/payments/providers/sep/sep.client';
import type { SepConfig } from '../src/payments/providers/sep/sep.config';
import type {
  SepTokenResult,
  SepVerifyResponse,
} from '../src/payments/providers/sep/sep.types';
import type { OrderLifecycleService } from '../src/orders/order-lifecycle.service';
import type { AuditService } from '../src/audit/audit.service';

const now = new Date('2026-07-31T07:00:00.000Z');
const orderId = '11111111-1111-4111-8111-111111111111';
const transactionId = '22222222-2222-4222-8222-222222222222';

function config(overrides: Partial<SepConfig> = {}): SepConfig {
  return {
    enabled: true,
    environment: 'sandbox',
    terminalId: '15445928',
    terminalNumber: 15445928,
    tokenUrl: 'https://sep.shaparak.ir/OnlinePG/OnlinePG',
    paymentUrl: 'https://sep.shaparak.ir/OnlinePG/OnlinePG',
    receiptUrl:
      'https://sep.shaparak.ir/verifyTxnRandomSessionkey/ipg/GetTransactionReceipt',
    verifyUrl:
      'https://sep.shaparak.ir/verifyTxnRandomSessionkey/ipg/VerifyTransaction',
    reverseUrl:
      'https://sep.shaparak.ir/verifyTxnRandomSessionkey/ipg/ReverseTransaction',
    callbackUrl: 'https://api.example.com/api/payments/sep/callback',
    frontendUrl: 'https://store.example.com',
    timeoutMs: 1_000,
    allowedPaymentHosts: new Set([
      'sep.shaparak.ir',
      'neo-pg.sep.ir',
    ]),
    ...overrides,
  };
}

function order(overrides: Partial<Order> = {}): Order {
  return {
    id: orderId,
    orderNumber: 'ARV-TEST-1001',
    gatewayOrderId: 'gateway-order-1001',
    userId: 'user-1',
    status: OrderStatus.PENDING_PAYMENT,
    paymentStatus: OrderPaymentStatus.PENDING,
    paymentMethod: 'online',
    paymentProvider: 'sep',
    amountRial: '1200000',
    phone: '09121234567',
    inventoryReservationStatus: InventoryReservationStatus.RESERVED,
    reservationExpiresAt: new Date('2026-07-31T07:20:00.000Z'),
    ...overrides,
  } as Order;
}

function transaction(
  targetOrder: Order,
  overrides: Partial<PaymentTransaction> = {},
): PaymentTransaction {
  return {
    id: transactionId,
    intentId: '33333333-3333-4333-8333-333333333333',
    orderId: targetOrder.id,
    order: targetOrder,
    attemptNumber: 1,
    provider: 'sep',
    status: PaymentAttemptStatus.VERIFYING,
    amountRial: targetOrder.amountRial,
    terminalId: '15445928',
    merchantOrderNumber: targetOrder.orderNumber,
    gatewayToken: 'bank-token-1',
    referenceNumber: null,
    rrn: null,
    traceNumber: null,
    responseCode: '2',
    ...overrides,
  } as PaymentTransaction;
}

function callback(
  overrides: Partial<PaymentCallbackSnapshot> = {},
): PaymentCallbackSnapshot {
  return {
    token: 'bank-token-1',
    state: 'OK',
    status: '2',
    terminalId: '15445928',
    amountRial: '1200000',
    orderNumber: 'ARV-TEST-1001',
    referenceNumber: 'SEP-REF-1001',
    rrn: 'SEP-RRN-1001',
    traceNumber: '100428',
    ...overrides,
  };
}

function verify(
  overrides: Partial<SepVerifyResponse> = {},
): SepVerifyResponse {
  return {
    Success: true,
    ResultCode: 0,
    ResultDescription: 'Success',
    TransactionDetail: {
      RRN: 'SEP-RRN-1001',
      RefNum: 'SEP-REF-1001',
      TerminalNumber: 15445928,
      OrginalAmount: 1_200_000,
      AffectiveAmount: 1_200_000,
      StraceNo: '100428',
    },
    ...overrides,
  };
}

function rawCallback(
  fields: Record<string, unknown>,
): RawSepCallbackPayload {
  return { method: 'POST', query: {}, body: fields };
}

test('SepClient uses the documented token, verify, reverse and X-IPG-Url contracts', async () => {
  const requests: Array<{ path: string; body: Record<string, unknown> }> = [];
  const server = createServer((request, response) => {
    let raw = '';
    request.setEncoding('utf8');
    request.on('data', (chunk) => {
      raw += chunk;
    });
    request.on('end', () => {
      const body = JSON.parse(raw) as Record<string, unknown>;
      requests.push({ path: request.url ?? '', body });
      response.setHeader('Content-Type', 'application/json');
      if (request.url === '/token') {
        response.setHeader(
          'X-IPG-Url',
          `http://127.0.0.1:${(server.address() as AddressInfo).port}/pay`,
        );
        response.end(JSON.stringify({ status: 1, token: 'real-token' }));
        return;
      }
      if (request.url === '/receipt') {
        response.end(JSON.stringify({
          Data: {
            State: 'OK', Status: 2, TerminalId: 15445928,
            Token: 'real-token', RefNum: 'SEP-REF-1001', ResNum: 'ARV-TEST-1001',
            TraceNo: '100428', Amount: 1_200_000, AffectiveAmount: 1_200_000,
            Rrn: 'SEP-RRN-1001',
          },
          HasError: false, ErrorCode: null, ErrorMessage: null, ValidationErrors: null,
        }));
        return;
      }
      response.end(JSON.stringify(verify()));
    });
  });
  await new Promise<void>((resolve) =>
    server.listen(0, '127.0.0.1', resolve),
  );
  const port = (server.address() as AddressInfo).port;
  const localConfig = config({
    tokenUrl: `http://127.0.0.1:${port}/token`,
    paymentUrl: `http://127.0.0.1:${port}/pay`,
    receiptUrl: `http://127.0.0.1:${port}/receipt`,
    verifyUrl: `http://127.0.0.1:${port}/verify`,
    reverseUrl: `http://127.0.0.1:${port}/reverse`,
    allowedPaymentHosts: new Set(),
  });
  const client = new SepClient(localConfig);
  try {
    const token = await client.requestToken({
      Action: 'Token',
      TerminalId: '15445928',
      Amount: 1_200_000,
      ResNum: 'ARV-TEST-1001',
      RedirectUrl: localConfig.callbackUrl,
      CellNumber: '9121234567',
      TokenExpiryInMin: 20,
    });
    const receipt = await client.getTransactionReceipt({
      Token: 'real-token',
      TerminalNumber: 15445928,
    });
    const verified = await client.verifyTransaction({
      RefNum: 'SEP-REF-1001',
      TerminalNumber: 15445928,
    });
    const reversed = await client.reverseTransaction({
      RefNum: 'SEP-REF-1001',
      TerminalNumber: 15445928,
    });

    assert.equal(token.token, 'real-token');
    assert.equal(token.paymentUrl, `http://127.0.0.1:${port}/pay`);
    assert.equal(receipt.Data?.ResNum, 'ARV-TEST-1001');
    assert.equal(verified.ResultCode, 0);
    assert.equal(reversed.Success, true);
    assert.deepEqual(
      requests.map((entry) => entry.path),
      ['/token', '/receipt', '/verify', '/reverse'],
    );
    assert.equal(requests[0].body.Amount, 1_200_000);
    assert.equal(requests[0].body.ResNum, 'ARV-TEST-1001');
    assert.equal(requests[1].body.Token, 'real-token');
    assert.equal(requests[2].body.RefNum, 'SEP-REF-1001');
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
});

test('SepClient applies a hard response timeout', async () => {
  const server = createServer((_request, response) => {
    setTimeout(() => response.end(JSON.stringify({ status: 1 })), 200);
  });
  await new Promise<void>((resolve) =>
    server.listen(0, '127.0.0.1', resolve),
  );
  const port = (server.address() as AddressInfo).port;
  const client = new SepClient(
    config({
      tokenUrl: `http://127.0.0.1:${port}/token`,
      paymentUrl: `http://127.0.0.1:${port}/pay`,
      timeoutMs: 25,
      allowedPaymentHosts: new Set(),
    }),
  );
  try {
    await assert.rejects(
      client.requestToken({
        Action: 'Token',
        TerminalId: '15445928',
        Amount: 1_200_000,
        ResNum: 'ARV-TEST-1001',
        RedirectUrl: 'https://api.example.com/api/payments/sep/callback',
      }),
      (error: unknown) =>
        error instanceof Error && /TIMEOUT/.test(String((error as { code?: string }).code)),
    );
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('successful finalization marks the order exactly once on replay', async () => {
  const targetOrder = order();
  const payment = transaction(targetOrder);
  const intent = {
    id: payment.intentId,
    orderId: targetOrder.id,
    provider: 'sep',
    status: PaymentIntentStatus.PROCESSING,
    amountRial: targetOrder.amountRial,
    succeededAttemptId: null,
  } as PaymentIntent;
  let markPaidCalls = 0;
  const transactionRepository = {
    findOne: async (options: { where: Record<string, unknown> }) => {
      if (options.where.id === transactionId) return payment;
      if (options.where.referenceNumber === 'SEP-REF-1001') return payment;
      return null;
    },
    save: async (value: PaymentTransaction) => value,
  };
  const orderRepository = {
    findOne: async () => targetOrder,
  };
  const intentRepository = {
    findOne: async () => intent,
    save: async (value: PaymentIntent) => value,
  };
  const manager = {
    getRepository(entity: unknown) {
      return entity === PaymentTransaction
        ? transactionRepository
        : entity === PaymentIntent
          ? intentRepository
          : orderRepository;
    },
  } as unknown as EntityManager;
  const dataSource = {
    transaction: async <T>(
      work: (value: EntityManager) => Promise<T>,
    ): Promise<T> => work(manager),
  } as unknown as DataSource;
  const lifecycle = {
    markPaid: async (
      _manager: EntityManager,
      _orderId: string,
      paidAt: Date,
    ) => {
      markPaidCalls += 1;
      targetOrder.status = OrderStatus.PAID;
      targetOrder.paymentStatus = OrderPaymentStatus.PAID;
      targetOrder.paidAt = paidAt;
      return targetOrder;
    },
  } as unknown as OrderLifecycleService;
  const audit = {
    record: async () => undefined,
  } as unknown as AuditService;
  const service = new PaymentFinalizationService(
    dataSource,
    lifecycle,
    audit,
  );

  const first = await service.finalizeVerifiedPayment(
    transactionId,
    callback(),
    verify(),
    now,
  );
  const second = await service.finalizeVerifiedPayment(
    transactionId,
    callback(),
    verify(),
    now,
  );

  assert.equal(first.replayed, false);
  assert.equal(second.replayed, true);
  assert.equal(markPaidCalls, 1);
  assert.equal(payment.status, PaymentAttemptStatus.SUCCEEDED);
  assert.equal(targetOrder.paymentStatus, OrderPaymentStatus.PAID);
});

test('amount mismatch and expired reservation are rejected before commit', () => {
  const targetOrder = order();
  const payment = transaction(targetOrder);
  assert.throws(
    () =>
      validateSepFinalization({
        transaction: payment,
        order: targetOrder,
        callback: callback({ amountRial: '1200001' }),
        verify: verify(),
        now,
      }),
    (error: unknown) =>
      error instanceof PaymentVerificationError &&
      error.code === 'AMOUNT_MISMATCH' &&
      error.shouldReverse,
  );
  assert.throws(
    () =>
      validateSepFinalization({
        transaction: payment,
        order: order({
          reservationExpiresAt: new Date(
            '2026-07-31T06:59:59.000Z',
          ),
        }),
        callback: callback(),
        verify: verify(),
        now,
      }),
    (error: unknown) =>
      error instanceof PaymentVerificationError &&
      error.code === 'RESERVATION_EXPIRED',
  );
});

test('callback normalization is case-insensitive but token-based', () => {
  assert.deepEqual(
    normalizeSepCallback(
      rawCallback({
        Token: 'bank-token-1',
        state: 'OK',
        Status: 2,
        MID: '15445928',
        Amount: '001200000',
        ResNum: 'ARV-TEST-1001',
        RefNum: 'SEP-REF-1001',
        RRN: 'SEP-RRN-1001',
        TraceNo: '100428',
      }),
    ),
    callback(),
  );
});

interface HarnessCalls {
  inboxWrites: number;
  kicks: number;
  tokenRequests: number;
  createdOrderIds: string[];
}

function paymentHarness(options: {
  found?: boolean;
  duplicate?: boolean;
  attemptStatus?: PaymentAttemptStatus;
} = {}): { service: PaymentsService; calls: HarnessCalls } {
  const targetOrder = order();
  const payment = transaction(targetOrder, {
    status:
      options.attemptStatus ?? PaymentAttemptStatus.CALLBACK_RECEIVED,
    attemptNumber: 2,
  });
  const calls: HarnessCalls = {
    inboxWrites: 0,
    kicks: 0,
    tokenRequests: 0,
    createdOrderIds: [],
  };
  const attempts = {
    createAttempt: async (requestedOrderId: string) => {
      calls.createdOrderIds.push(requestedOrderId);
      return {
        order: targetOrder,
        transaction: transaction(targetOrder, {
          attemptNumber: 2,
          status: PaymentAttemptStatus.INITIATED,
        }),
        reused: false,
      };
    },
    saveGatewayRequest: async () => undefined,
    markTokenReceived: async () => payment,
    markFailed: async () => {
      return undefined;
    },
    markRedirected: async () => payment,
  } as unknown as PaymentAttemptService;
  const tokenResult: SepTokenResult = {
    token: 'new-token',
    paymentUrl: 'https://sep.shaparak.ir/OnlinePG/OnlinePG',
    response: { status: 1, token: 'new-token' },
  };
  const sepClient = {
    requestToken: async () => {
      calls.tokenRequests += 1;
      return tokenResult;
    },
  } as unknown as SepClient;
  const inbox = {
    ingest: async () => {
      calls.inboxWrites += 1;
      return {
        inbox: {},
        duplicate: options.duplicate ?? false,
        orderNumber: options.found === false ? null : targetOrder.orderNumber,
      };
    },
  };
  const reconciliation = { kick: () => { calls.kicks += 1; } };
  return {
    service: new PaymentsService(
      config(),
      sepClient,
      attempts,
      inbox as never,
      reconciliation as never,
    ),
    calls,
  };
}

test('callback request persists to inbox and returns before Verify', async () => {
  const success = paymentHarness();
  const successful = await success.service.handleSepCallback(
    rawCallback({
      Token: 'bank-token-1',
      State: 'OK',
      Status: '2',
      TerminalId: '15445928',
      Amount: '1200000',
      ResNum: 'ARV-TEST-1001',
      RefNum: 'SEP-REF-1001',
      RRN: 'SEP-RRN-1001',
      TraceNo: '100428',
    }),
  );
  assert.equal(successful.state, 'pending');
  assert.equal(success.calls.inboxWrites, 1);
  assert.equal(success.calls.kicks, 1);

  const failed = paymentHarness();
  const failure = await failed.service.handleSepCallback(
    rawCallback({
      Token: 'bank-token-1',
      State: 'Failed',
      Status: '3',
    }),
  );
  assert.equal(failure.state, 'pending');

  const canceled = paymentHarness();
  const cancellation = await canceled.service.handleSepCallback(
    rawCallback({
      Token: 'bank-token-1',
      State: 'CanceledByUser',
      Status: '1',
    }),
  );
  assert.equal(cancellation.state, 'pending');

  const duplicate = paymentHarness({
    duplicate: true,
    attemptStatus: PaymentAttemptStatus.SUCCEEDED,
  });
  const replay = await duplicate.service.handleSepCallback(
    rawCallback({ Token: 'bank-token-1' }),
  );
  assert.equal(replay.state, 'pending');

  const unknown = paymentHarness({ found: false });
  const unknownResult = await unknown.service.handleSepCallback(
    rawCallback({ Token: 'unknown-token' }),
  );
  assert.equal(unknownResult.state, 'unknown');
  assert.equal(unknown.calls.inboxWrites, 1);
});

test('retry creates a new attempt and token for the same order', async () => {
  const { service, calls } = paymentHarness();
  const result = await service.retrySepPayment(orderId, 'user-1', {
    requestId: 'retry-test',
  });

  assert.deepEqual(calls.createdOrderIds, [orderId]);
  assert.equal(calls.tokenRequests, 1);
  assert.equal(result.attemptNumber, 2);
  assert.equal(result.paymentTransactionId, transactionId);
  assert.deepEqual(result.redirect.fields, {
    Token: 'new-token',
    GetMethod: '',
  });
});

test('OpenAPI exposes the complete Task 15 contract without redirectUrl', async () => {
  const contract = JSON.parse(
    await readFile(resolve(process.cwd(), 'openapi.json'), 'utf8'),
  ) as {
    paths: Record<string, unknown>;
    components: {
      schemas: {
        StartPaymentResponseDto: {
          properties: Record<string, unknown>;
          required: string[];
        };
      };
    };
  };
  for (const path of [
    '/api/checkout/shipping-methods',
    '/api/payments/sep/start/{orderId}',
    '/api/payments/sep/callback',
    '/api/payments/orders/{orderId}/retry',
    '/api/orders/{orderNumber}/payment-status',
  ]) {
    assert.ok(contract.paths[path], `${path} must be exported`);
  }
  const start = contract.components.schemas.StartPaymentResponseDto;
  assert.equal('redirectUrl' in start.properties, false);
  assert.deepEqual(start.required, [
    'paymentTransactionId',
    'attemptNumber',
    'provider',
    'redirect',
  ]);
});
