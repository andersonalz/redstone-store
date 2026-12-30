import { randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';

type TokenRequest = {
  Action: string;
  TerminalId: string;
  Amount: number;
  ResNum: string;
  RedirectUrl: string;
};

type Payment = TokenRequest & {
  token: string;
  outcome?: 'success' | 'failed' | 'canceled';
  referenceNumber?: string;
  rrn?: string;
  traceNumber?: string;
};

const payments = new Map<string, Payment>();
const references = new Map<string, Payment>();
const port = Number(process.env.E2E_SEP_PORT ?? 3102);
const publicUrl = (
  process.env.E2E_SEP_PUBLIC_URL ?? `http://127.0.0.1:${port}`
).replace(/\/$/, '');

createServer(async (request, response) => {
  try {
    const url = new URL(
      request.url ?? '/',
      `http://${request.headers.host ?? '127.0.0.1'}`,
    );
    if (request.method === 'GET' && url.pathname === '/health') {
      return json(response, 200, { ok: true, runId: process.env.E2E_RUN_ID ?? null });
    }
    if (request.method === 'POST' && url.pathname === '/token') {
      const input = await jsonBody<TokenRequest>(request);
      if (
        input.Action !== 'Token' ||
        !/^\d+$/.test(input.TerminalId) ||
        !Number.isSafeInteger(input.Amount) ||
        input.Amount <= 0 ||
        !input.ResNum ||
        !isHttpUrl(input.RedirectUrl)
      ) {
        return json(response, 200, {
          status: -1,
          errorCode: 'INVALID_REQUEST',
          errorDesc: 'Invalid sandbox token request',
        });
      }
      const token = `e2e-${randomUUID()}`;
      payments.set(token, { ...input, token });
      response.setHeader('x-ipg-url', `${publicUrl}/pay`);
      return json(response, 200, { status: 1, token });
    }
    if (request.method === 'POST' && url.pathname === '/pay') {
      const input = await formBody(request);
      const payment = payments.get(input.Token ?? '');
      if (!payment) return html(response, 404, '<h1>توکن نامعتبر است</h1>');
      return html(response, 200, paymentPage(payment));
    }
    if (request.method === 'POST' && url.pathname === '/complete') {
      const input = await formBody(request);
      const payment = payments.get(input.Token ?? '');
      if (!payment) return html(response, 404, '<h1>توکن نامعتبر است</h1>');
      const mode = input.Mode === 'success'
        ? 'success'
        : input.Mode === 'canceled'
          ? 'canceled'
          : 'failed';
      payment.outcome = mode;
      if (mode === 'success' && !payment.referenceNumber) {
        payment.referenceNumber = `SEP-E2E-${randomUUID().slice(0, 18)}`;
        payment.rrn = String(Date.now()).padEnd(12, '0').slice(0, 12);
        payment.traceNumber = String(Math.floor(Math.random() * 9_000_000) + 1_000_000);
        references.set(payment.referenceNumber, payment);
      }
      return html(response, 200, callbackPage(payment, mode));
    }
    if (request.method === 'POST' && url.pathname === '/receipt') {
      const input = await jsonBody<{ Token?: string; RefNum?: string; TerminalNumber?: number }>(request);
      const payment = input.Token
        ? payments.get(input.Token)
        : input.RefNum
          ? references.get(input.RefNum)
          : undefined;
      if (!payment || Number(payment.TerminalId) !== input.TerminalNumber) {
        return json(response, 200, {
          Data: null,
          HasError: true,
          ErrorCode: 8,
          ErrorMessage: 'Transaction receipt not found in SEP E2E sandbox',
          ValidationErrors: null,
        });
      }
      const state = payment.outcome === 'success'
        ? { State: 'OK', Status: 2 }
        : payment.outcome === 'canceled'
          ? { State: 'CanceledByUser', Status: 1 }
          : payment.outcome === 'failed'
            ? { State: 'Failed', Status: 3 }
            : { State: 'InProgress', Status: 0 };
      return json(response, 200, {
        Data: {
          ...state,
          TerminalId: Number(payment.TerminalId),
          Token: payment.token,
          RefNum: payment.referenceNumber ?? null,
          ResNum: payment.ResNum,
          TraceNo: payment.traceNumber ?? '',
          Amount: payment.Amount,
          AffectiveAmount: payment.Amount,
          Rrn: payment.rrn ?? null,
          HashedCardNumber: payment.outcome === 'success' ? 'E2E-HASHED-PAN' : null,
        },
        HasError: false,
        ErrorCode: null,
        ErrorMessage: null,
        ValidationErrors: null,
      });
    }
    if (request.method === 'POST' && url.pathname === '/verify') {
      const input = await jsonBody<{ RefNum?: string; TerminalNumber?: number }>(request);
      const payment = input.RefNum ? references.get(input.RefNum) : undefined;
      if (!payment || Number(payment.TerminalId) !== input.TerminalNumber) {
        return json(response, 200, {
          Success: false,
          ResultCode: -2,
          ResultDescription: 'Transaction not found in SEP E2E sandbox',
        });
      }
      return json(response, 200, {
        Success: true,
        ResultCode: 0,
        ResultDescription: 'Successful',
        TransactionDetail: {
          RRN: payment.rrn,
          RefNum: payment.referenceNumber,
          MaskedPan: '621986******1234',
          TerminalNumber: Number(payment.TerminalId),
          OrginalAmount: payment.Amount,
          AffectiveAmount: payment.Amount,
          StraceNo: payment.traceNumber,
        },
      });
    }
    if (request.method === 'POST' && url.pathname === '/reverse') {
      const input = await jsonBody<{ RefNum?: string; TerminalNumber?: number }>(request);
      const payment = input.RefNum ? references.get(input.RefNum) : undefined;
      if (!payment || Number(payment.TerminalId) !== input.TerminalNumber) {
        return json(response, 200, {
          Success: false,
          ResultCode: -2,
          ResultDescription: 'Transaction not found for Reverse',
        });
      }
      return json(response, 200, {
        Success: true,
        ResultCode: 0,
        ResultDescription: 'Reversed by SEP E2E sandbox',
        TransactionDetail: {
          RRN: payment.rrn,
          RefNum: payment.referenceNumber,
          TerminalNumber: Number(payment.TerminalId),
          OrginalAmount: payment.Amount,
          AffectiveAmount: payment.Amount,
          StraceNo: payment.traceNumber,
        },
      });
    }
    return json(response, 404, { error: 'Not found' });
  } catch (error: unknown) {
    return json(response, 500, {
      error: error instanceof Error ? error.message : 'SEP sandbox failure',
    });
  }
}).listen(port, '0.0.0.0');

function paymentPage(payment: Payment): string {
  return `<!doctype html>
<html lang="fa" dir="rtl"><head><meta charset="utf-8"><title>SEP E2E Sandbox</title>
<style>body{font-family:system-ui;background:#f4f6f8;margin:0;display:grid;place-items:center;min-height:100vh}.card{background:#fff;padding:32px;border-radius:16px;box-shadow:0 12px 40px #0002;width:min(480px,90vw)}button{width:100%;padding:13px;margin-top:12px;border:0;border-radius:10px;font-weight:700;cursor:pointer}.success{background:#147d4b;color:#fff}.failed{background:#c0392b;color:#fff}.cancel{background:#e7e7e7}</style></head>
<body><main class="card"><h1>SEP Sandbox</h1><p>شماره سفارش: <b dir="ltr">${escapeHtml(payment.ResNum)}</b></p><p>مبلغ: ${payment.Amount.toLocaleString('fa-IR')} ریال</p>
${button(payment.token, 'success', 'پرداخت موفق', 'success')}
${button(payment.token, 'failed', 'پرداخت ناموفق', 'failed')}
${button(payment.token, 'canceled', 'لغو پرداخت', 'cancel')}
</main></body></html>`;
}

function button(token: string, mode: string, label: string, className: string) {
  return `<form method="post" action="/complete"><input type="hidden" name="Token" value="${escapeHtml(token)}"><input type="hidden" name="Mode" value="${mode}"><button class="${className}" type="submit">${label}</button></form>`;
}

function callbackPage(payment: Payment, mode?: string): string {
  const status = mode === 'success' ? '2' : mode === 'canceled' ? '1' : '3';
  const state = mode === 'success' ? 'OK' : mode === 'canceled' ? 'CanceledByUser' : 'Failed';
  const fields: Record<string, string> = {
    Token: payment.token,
    State: state,
    Status: status,
    TerminalId: payment.TerminalId,
    Amount: String(payment.Amount),
    ResNum: payment.ResNum,
    RefNum: payment.referenceNumber ?? '',
    RRN: payment.rrn ?? '',
    TraceNo: payment.traceNumber ?? '',
  };
  return `<!doctype html><html><head><meta charset="utf-8"><title>SEP Callback</title></head><body>
<form id="callback" method="get" action="${escapeHtml(payment.RedirectUrl)}">${Object.entries(fields).map(([name, value]) => `<input type="hidden" name="${name}" value="${escapeHtml(value)}">`).join('')}</form>
<script>document.getElementById('callback').submit()</script></body></html>`;
}

async function jsonBody<T>(request: IncomingMessage): Promise<T> {
  return JSON.parse(await rawBody(request)) as T;
}

async function formBody(request: IncomingMessage): Promise<Record<string, string>> {
  return Object.fromEntries(new URLSearchParams(await rawBody(request)));
}

async function rawBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const value = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += value.length;
    if (size > 64 * 1024) throw new Error('Request body is too large');
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function isHttpUrl(value: string): boolean {
  try {
    return ['http:', 'https:'].includes(new URL(value).protocol);
  } catch {
    return false;
  }
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character] ?? character);
}

function json(response: ServerResponse, status: number, value: unknown) {
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(value));
}

function html(response: ServerResponse, status: number, value: string) {
  response.writeHead(status, {
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'no-store',
  });
  response.end(value);
}
