import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

type TokenRequest = {
  Amount: number;
  ResNum: string;
  TerminalId: string;
};

type ReceiptStatus = 0 | 1 | 2 | 3;

type ReceiptRecord = {
  State: 'InProgress' | 'CanceledByUser' | 'OK' | 'Failed';
  Status: ReceiptStatus;
  TerminalId: number;
  Token: string;
  RefNum: string | null;
  ResNum: string;
  TraceNo: string;
  Amount: number;
  AffectiveAmount: number;
  Rrn: string | null;
};

export class SepFixtureServer {
  private server: Server | null = null;
  private tokenSequence = 0;
  private readonly tokenRequests = new Map<string, TokenRequest>();
  private readonly receipts = new Map<string, ReceiptRecord>();
  private readonly receiptByReference = new Map<string, ReceiptRecord>();

  tokenFailure = false;
  tokenCount = 0;
  tokenDropResponse = false;
  tokenDelayMs = 0;
  receiptHttpFailures = 0;
  receiptDelayMs = 0;
  receiptCount = 0;
  verifySuccess = true;
  verifyAmountRial: number | null = null;
  verifyResultCode = 0;
  verifyHttpFailures = 0;
  verifyDelayMs = 0;
  verifyCount = 0;
  reverseSuccess = true;
  reverseResultCode = 0;
  reverseHttpFailures = 0;
  reverseDelayMs = 0;
  reverseCount = 0;
  reverseReferenceMissing = false;
  lastIssuedToken: string | null = null;

  async start(): Promise<void> {
    this.server = createServer((request, response) => {
      let raw = '';
      request.setEncoding('utf8');
      request.on('data', (chunk) => {
        raw += chunk;
      });
      request.on('end', () => {
        const body = raw
          ? (JSON.parse(raw) as Record<string, unknown>)
          : {};
        response.setHeader('Content-Type', 'application/json');

        if (request.url === '/token') {
          this.tokenCount += 1;
          if (this.tokenFailure) {
            response.end(JSON.stringify({
              status: -1,
              errorCode: 'TOKEN_DENIED',
              errorDesc: 'Token denied by integration fixture',
            }));
            return;
          }
          this.tokenSequence += 1;
          this.lastIssuedToken = `integration-token-${this.tokenSequence}`;
          this.tokenRequests.set(this.lastIssuedToken, body as TokenRequest);
          if (this.tokenDropResponse) {
            response.destroy();
            return;
          }
          response.setHeader('X-IPG-Url', `${this.baseUrl()}/pay`);
          this.endAfter(response, this.tokenDelayMs, {
            status: 1,
            token: this.lastIssuedToken,
          });
          return;
        }

        if (request.url === '/receipt') {
          this.receiptCount += 1;
          if (this.receiptHttpFailures > 0) {
            this.receiptHttpFailures -= 1;
            response.statusCode = 500;
            response.end(JSON.stringify({ error: 'receipt unavailable' }));
            return;
          }
          const token = String(body.Token ?? '');
          const tokenRequest = this.tokenRequests.get(token);
          if (!tokenRequest) {
            this.endAfter(response, this.receiptDelayMs, {
              Data: null,
              HasError: true,
              ErrorCode: 8,
              ErrorMessage: 'Token was not found',
              ValidationErrors: null,
            });
            return;
          }
          const receipt = this.receipts.get(token) ?? this.inProgressReceipt(token, tokenRequest);
          this.endAfter(response, this.receiptDelayMs, {
            Data: receipt,
            HasError: false,
            ErrorCode: null,
            ErrorMessage: null,
            ValidationErrors: null,
          });
          return;
        }

        if (request.url === '/verify') {
          this.verifyCount += 1;
          if (this.verifyHttpFailures > 0) {
            this.verifyHttpFailures -= 1;
            response.statusCode = 500;
            response.end(JSON.stringify({ error: 'verify unavailable' }));
            return;
          }
          const reference = String(body.RefNum ?? '');
          const receipt = this.receiptByReference.get(reference);
          const amount = this.verifyAmountRial ?? receipt?.Amount ?? 0;
          this.endAfter(response, this.verifyDelayMs, {
            Success: this.verifySuccess,
            ResultCode: this.verifyResultCode,
            ResultDescription: this.verifySuccess ? 'Success' : 'Rejected',
            TransactionDetail: this.verifySuccess
              ? {
                  RRN: receipt?.Rrn ?? `RRN-${reference}`,
                  RefNum: reference,
                  TerminalNumber: receipt?.TerminalId ?? 15445928,
                  OrginalAmount: amount,
                  AffectiveAmount: amount,
                  StraceNo: receipt?.TraceNo ?? '100428',
                }
              : null,
          });
          return;
        }

        if (request.url === '/reverse') {
          this.reverseCount += 1;
          if (this.reverseHttpFailures > 0) {
            this.reverseHttpFailures -= 1;
            response.statusCode = 500;
            response.end(JSON.stringify({ error: 'reverse unavailable' }));
            return;
          }
          const reference = String(body.RefNum ?? '');
          const receipt = this.receiptByReference.get(reference);
          this.endAfter(response, this.reverseDelayMs, {
            Success: this.reverseSuccess,
            ResultCode: this.reverseResultCode,
            ResultDescription: this.reverseSuccess ? 'Reversed' : 'Rejected',
            TransactionDetail: this.reverseReferenceMissing
              ? undefined
              : {
                  RRN: receipt?.Rrn ?? `RRN-${reference}`,
                  RefNum: reference,
                  TerminalNumber: receipt?.TerminalId ?? 15445928,
                  OrginalAmount: receipt?.Amount ?? 0,
                  AffectiveAmount: receipt?.AffectiveAmount ?? receipt?.Amount ?? 0,
                  StraceNo: receipt?.TraceNo ?? '100428',
                },
          });
          return;
        }

        response.statusCode = 404;
        response.end(JSON.stringify({ error: 'not found' }));
      });
    });
    await new Promise<void>((resolve, reject) => {
      this.server!.once('error', reject);
      this.server!.listen(0, '127.0.0.1', resolve);
    });
    process.env.SEP_TOKEN_URL = `${this.baseUrl()}/token`;
    process.env.SEP_PAYMENT_URL = `${this.baseUrl()}/pay`;
    process.env.SEP_RECEIPT_URL = `${this.baseUrl()}/receipt`;
    process.env.SEP_VERIFY_URL = `${this.baseUrl()}/verify`;
    process.env.SEP_REVERSE_URL = `${this.baseUrl()}/reverse`;
    process.env.PAYMENT_ENVIRONMENT = 'sandbox';
  }

  setReceiptFromCallback(
    token: string,
    reference: string,
    overrides: Record<string, string> = {},
  ): void {
    const request = this.tokenRequests.get(token);
    if (!request) throw new Error(`Unknown fixture token: ${token}`);
    const state = String(overrides.State ?? 'OK');
    const status = Number(overrides.Status ?? (state === 'OK' ? 2 : state === 'CanceledByUser' ? 1 : 3)) as ReceiptStatus;
    const refNum = String(overrides.RefNum ?? reference).trim() || null;
    const receipt: ReceiptRecord = {
      State: status === 0 ? 'InProgress' : status === 1 ? 'CanceledByUser' : status === 2 ? 'OK' : 'Failed',
      Status: status,
      TerminalId: Number(overrides.TerminalId ?? request.TerminalId),
      Token: token,
      RefNum: refNum,
      ResNum: String(overrides.ResNum ?? request.ResNum),
      TraceNo: String(overrides.TraceNo ?? '100428'),
      Amount: Number(overrides.Amount ?? request.Amount),
      AffectiveAmount: Number(overrides.AffectiveAmount ?? overrides.Amount ?? request.Amount),
      Rrn: String(overrides.RRN ?? (refNum ? `RRN-${refNum}` : '')).trim() || null,
    };
    this.receipts.set(token, receipt);
    if (refNum) this.receiptByReference.set(refNum, receipt);
  }

  setReceiptInProgress(token: string): void {
    const request = this.tokenRequests.get(token);
    if (!request) throw new Error(`Unknown fixture token: ${token}`);
    this.receipts.set(token, this.inProgressReceipt(token, request));
  }

  reset(): void {
    this.tokenSequence = 0;
    this.tokenFailure = false;
    this.tokenCount = 0;
    this.tokenDropResponse = false;
    this.tokenDelayMs = 0;
    this.receiptHttpFailures = 0;
    this.receiptDelayMs = 0;
    this.receiptCount = 0;
    this.verifySuccess = true;
    this.verifyAmountRial = null;
    this.verifyResultCode = 0;
    this.verifyHttpFailures = 0;
    this.verifyDelayMs = 0;
    this.verifyCount = 0;
    this.reverseSuccess = true;
    this.reverseResultCode = 0;
    this.reverseHttpFailures = 0;
    this.reverseDelayMs = 0;
    this.reverseCount = 0;
    this.reverseReferenceMissing = false;
    this.lastIssuedToken = null;
    this.tokenRequests.clear();
    this.receipts.clear();
    this.receiptByReference.clear();
  }

  async stop(): Promise<void> {
    if (!this.server) return;
    await new Promise<void>((resolve, reject) => {
      this.server!.close((error) => (error ? reject(error) : resolve()));
    });
    this.server = null;
  }

  private inProgressReceipt(token: string, request: TokenRequest): ReceiptRecord {
    return {
      State: 'InProgress',
      Status: 0,
      TerminalId: Number(request.TerminalId),
      Token: token,
      RefNum: null,
      ResNum: request.ResNum,
      TraceNo: '',
      Amount: request.Amount,
      AffectiveAmount: request.Amount,
      Rrn: null,
    };
  }

  private baseUrl(): string {
    if (!this.server) throw new Error('SEP fixture server has not started.');
    const address = this.server.address() as AddressInfo | null;
    if (!address) throw new Error('SEP fixture server has no listening address.');
    return `http://127.0.0.1:${address.port}`;
  }

  private endAfter(
    response: import('node:http').ServerResponse,
    delayMs: number,
    body: unknown,
  ): void {
    const finish = () => {
      if (!response.destroyed) response.end(JSON.stringify(body));
    };
    if (delayMs > 0) setTimeout(finish, delayMs);
    else finish();
  }
}
