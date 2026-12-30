export interface SepTokenRequest {
  Action: 'Token';
  TerminalId: string;
  Amount: number;
  ResNum: string;
  RedirectUrl: string;
  CellNumber?: string;
  TokenExpiryInMin?: number;
}

export interface SepTokenResponse {
  status: number;
  token?: string;
  errorCode?: string | number;
  errorDesc?: string;
}

export interface SepTokenResult {
  token: string;
  paymentUrl: string;
  response: SepTokenResponse;
}


export interface SepReceiptRequest {
  Token?: string;
  RefNum?: string;
  Rrn?: number | string;
  TerminalNumber: number;
}

export interface SepPaymentReceipt {
  State: string;
  Status: number;
  TerminalId: number;
  Token: string;
  RefNum: string | null;
  ResNum: string | null;
  TraceNo: number | string;
  Amount: number;
  AffectiveAmount: number;
  Rrn: number | string | null;
  HashedCardNumber?: string | null;
}

export interface SepReceiptResponse {
  Data: SepPaymentReceipt | null;
  HasError: boolean;
  ErrorCode: number | null;
  ErrorMessage: string | null;
  ValidationErrors?: Array<{ FieldName: string; ErrorMessages: string[] }> | null;
}

export interface SepVerifyRequest {
  RefNum: string;
  TerminalNumber: number;
}

export interface SepTransactionDetail {
  RRN: string;
  RefNum: string;
  MaskedPan?: string;
  HashedPan?: string;
  TerminalNumber: number;
  OrginalAmount: number;
  AffectiveAmount: number;
  StraceDate?: string;
  StraceNo: string;
}

export interface SepVerifyResponse {
  TransactionDetail?: SepTransactionDetail;
  ResultCode: number;
  ResultDescription: string;
  Success: boolean;
}

export interface SepReverseResponse extends SepVerifyResponse {
  ReferenceNumber?: string;
}

export class SepClientError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly providerResponse: unknown = null,
  ) {
    super(message);
    this.name = 'SepClientError';
  }
}
