import "server-only";

import { apiServer } from "./api-server";
import type { components } from "./generated/api-schema";


export type CheckoutSnapshot = components["schemas"]["CheckoutResponseDto"];

export type OrderStatus =
  | "pending_payment"
  | "payment_resolution_required"
  | "paid"
  | "processing"
  | "shipped"
  | "delivered"
  | "canceled"
  | "expired"
  | "refund_pending"
  | "refunded";

export type OrderPaymentStatus =
  | "pending"
  | "paid"
  | "failed"
  | "canceled"
  | "reverse_pending"
  | "reversed"
  | "financial_review"
  | "refund_pending"
  | "refunded";

export type PaymentAttemptStatus =
  | "created"
  | "token_requesting"
  | "token_ready"
  | "redirected"
  | "callback_received"
  | "verify_pending"
  | "verifying"
  | "verify_retry_pending"
  | "succeeded"
  | "failed_confirmed"
  | "canceled_confirmed"
  | "expired"
  | "reverse_pending"
  | "reverse_retry_pending"
  | "reversed"
  | "manual_review";

export type PaymentDisplayState =
  | "paid"
  | "failed"
  | "canceled"
  | "processing"
  | "expired"
  | "financial_review"
  | "reverse_pending"
  | "reversed";

export type ReturnStatus =
  | "submitted"
  | "approved"
  | "rejected"
  | "received"
  | "refund_pending"
  | "refunded"
  | "refund_failed"
  | "canceled";

export type CustomerReturn = {
  id: string;
  kind: string;
  reason: string;
  status: ReturnStatus;
  refundReference: string | null;
  refundAmountRial: number;
  refundRequestedAt: string | null;
  refundedAt: string | null;
  refundFailedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type LatestPaymentAttempt = {
  attemptNumber: number;
  provider: string;
  status: PaymentAttemptStatus;
  referenceNumber: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  failedAt: string | null;
  createdAt: string;
};

export type OrderSummary = {
  orderId: string | null;
  orderNumber: string;
  status: OrderStatus;
  paymentStatus: OrderPaymentStatus;
  totalToman: number;
  createdAt: string;
  latestPayment: LatestPaymentAttempt | null;
};

export type OrderItem = {
  productId: number | null;
  sku: string;
  title: string;
  quantity: number;
  unitPriceToman: number;
  lineTotalToman: number;
};

export type OrderDetail = OrderSummary & {
  subtotalToman: number;
  shippingToman: number;
  discountToman: number;
  recipientName: string | null;
  phone: string | null;
  province: string | null;
  city: string | null;
  address: string | null;
  postalCode: string | null;
  unit: string | null;
  carrier: string | null;
  trackingCode: string | null;
  shippedAt: string | null;
  returnRequest: CustomerReturn | null;
  items: OrderItem[];
};

export type PaymentStatusResult = {
  orderId: string | null;
  orderNumber: string;
  orderStatus: OrderStatus;
  paymentStatus: OrderPaymentStatus;
  latestPayment: LatestPaymentAttempt | null;
};

export type AccountOverview = {
  fullName: string;
  email: string;
  phone: string | null;
  recentOrders: OrderSummary[];
  orderCount: number | null;
  paidCount: number | null;
  activeOrders: number | null;
};

const ORDER_STATUSES = new Set<OrderStatus>([
  "pending_payment",
  "payment_resolution_required",
  "paid",
  "processing",
  "shipped",
  "delivered",
  "canceled",
  "expired",
  "refund_pending",
  "refunded",
]);
const PAYMENT_STATUSES = new Set<OrderPaymentStatus>([
  "pending",
  "paid",
  "failed",
  "canceled",
  "reverse_pending",
  "reversed",
  "financial_review",
  "refund_pending",
  "refunded",
]);
const ATTEMPT_STATUSES = new Set<PaymentAttemptStatus>([
  "created",
  "token_requesting",
  "token_ready",
  "redirected",
  "callback_received",
  "verify_pending",
  "verifying",
  "verify_retry_pending",
  "succeeded",
  "failed_confirmed",
  "canceled_confirmed",
  "expired",
  "reverse_pending",
  "reverse_retry_pending",
  "reversed",
  "manual_review",
]);
const RETURN_STATUSES = new Set<ReturnStatus>([
  "submitted",
  "approved",
  "rejected",
  "received",
  "refund_pending",
  "refunded",
  "refund_failed",
  "canceled",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readString(
  value: unknown,
  fallback = "",
): string {
  return typeof value === "string" && value.trim() ? value.trim() : fallback;
}

function readNullableString(value: unknown): string | null {
  const parsed = readString(value);
  return parsed || null;
}

function readMoney(value: unknown): number {
  const parsed =
    typeof value === "string" && value.trim() ? Number(value) : value;
  return typeof parsed === "number" &&
    Number.isSafeInteger(parsed) &&
    parsed >= 0
    ? parsed
    : 0;
}

function readPositiveInteger(value: unknown): number | null {
  const parsed =
    typeof value === "string" && value.trim() ? Number(value) : value;
  return typeof parsed === "number" &&
    Number.isSafeInteger(parsed) &&
    parsed > 0
    ? parsed
    : null;
}

function readDate(value: unknown): string {
  if (typeof value !== "string") return "";
  const time = Date.parse(value);
  return Number.isFinite(time) ? new Date(time).toISOString() : "";
}

function readOrderStatus(value: unknown): OrderStatus {
  return typeof value === "string" && ORDER_STATUSES.has(value as OrderStatus)
    ? (value as OrderStatus)
    : "pending_payment";
}

function readPaymentStatus(value: unknown): OrderPaymentStatus {
  return typeof value === "string" &&
    PAYMENT_STATUSES.has(value as OrderPaymentStatus)
    ? (value as OrderPaymentStatus)
    : "pending";
}

export function normalizeLatestPayment(
  value: unknown,
): LatestPaymentAttempt | null {
  if (!isRecord(value)) return null;
  const attemptNumber = readPositiveInteger(value.attemptNumber);
  const status =
    typeof value.status === "string" &&
    ATTEMPT_STATUSES.has(value.status as PaymentAttemptStatus)
      ? (value.status as PaymentAttemptStatus)
      : null;
  if (!attemptNumber || !status) return null;
  return {
    attemptNumber,
    provider: readString(value.provider, "sep"),
    status,
    referenceNumber: readNullableString(value.referenceNumber),
    errorCode: readNullableString(value.errorCode),
    errorMessage: readNullableString(value.errorMessage),
    failedAt: readDate(value.failedAt) || null,
    createdAt: readDate(value.createdAt),
  };
}

function normalizeSummary(value: unknown): OrderSummary | null {
  if (!isRecord(value)) return null;
  const orderNumber = readString(value.orderNumber);
  if (!orderNumber) return null;
  return {
    orderId:
      readNullableString(value.orderId) ?? readNullableString(value.id),
    orderNumber,
    status: readOrderStatus(value.status ?? value.orderStatus),
    paymentStatus: readPaymentStatus(value.paymentStatus),
    totalToman: readMoney(value.totalToman),
    createdAt: readDate(value.createdAt),
    latestPayment: normalizeLatestPayment(value.latestPayment),
  };
}

function normalizeItem(value: unknown): OrderItem | null {
  if (!isRecord(value)) return null;
  const sku = readString(value.sku);
  const title = readString(value.title);
  const quantity = readPositiveInteger(value.quantity);
  if ((!sku && !title) || !quantity) return null;
  return {
    productId: readPositiveInteger(value.productId),
    sku,
    title,
    quantity,
    unitPriceToman: readMoney(value.unitPriceToman),
    lineTotalToman: readMoney(value.lineTotalToman),
  };
}

function normalizeReturn(value: unknown): CustomerReturn | null {
  if (!isRecord(value)) return null;
  const id = readString(value.id);
  const status =
    typeof value.status === "string" &&
    RETURN_STATUSES.has(value.status as ReturnStatus)
      ? (value.status as ReturnStatus)
      : null;
  if (!id || !status) return null;
  return {
    id,
    kind: readString(value.kind),
    reason: readString(value.reason),
    status,
    refundReference: readNullableString(value.refundReference),
    refundAmountRial: readMoney(value.refundAmountRial),
    refundRequestedAt: readDate(value.refundRequestedAt) || null,
    refundedAt: readDate(value.refundedAt) || null,
    refundFailedAt: readDate(value.refundFailedAt) || null,
    createdAt: readDate(value.createdAt),
    updatedAt: readDate(value.updatedAt),
  };
}

function unwrapRecord(value: unknown, key: string): unknown {
  return isRecord(value) && key in value ? value[key] : value;
}

export function normalizeOrdersResponse(value: unknown): OrderSummary[] {
  const source = Array.isArray(value)
    ? value
    : isRecord(value) && Array.isArray(value.orders)
      ? value.orders
      : [];
  const byNumber = new Map<string, OrderSummary>();
  for (const candidate of source) {
    const order = normalizeSummary(candidate);
    if (!order) continue;
    const previous = byNumber.get(order.orderNumber);
    if (
      !previous ||
      Date.parse(order.createdAt || "1970-01-01") >=
        Date.parse(previous.createdAt || "1970-01-01")
    ) {
      byNumber.set(order.orderNumber, order);
    }
  }
  return [...byNumber.values()].sort(
    (first, second) =>
      Date.parse(second.createdAt || "1970-01-01") -
      Date.parse(first.createdAt || "1970-01-01"),
  );
}

export function normalizeOrderDetail(value: unknown): OrderDetail | null {
  const raw = unwrapRecord(value, "order");
  const summary = normalizeSummary(raw);
  if (!summary || !isRecord(raw)) return null;
  const items = Array.isArray(raw.items)
    ? raw.items
        .map(normalizeItem)
        .filter((item): item is OrderItem => item !== null)
    : [];
  return {
    ...summary,
    subtotalToman: readMoney(raw.subtotalToman),
    shippingToman: readMoney(raw.shippingToman),
    discountToman: readMoney(raw.discountToman),
    recipientName: readNullableString(raw.recipientName),
    phone: readNullableString(raw.phone),
    province: readNullableString(raw.province),
    city: readNullableString(raw.city),
    address: readNullableString(raw.address),
    postalCode: readNullableString(raw.postalCode),
    unit: readNullableString(raw.unit),
    carrier: readNullableString(raw.carrier),
    trackingCode: readNullableString(raw.trackingCode),
    shippedAt: readDate(raw.shippedAt) || null,
    returnRequest: normalizeReturn(raw.returnRequest),
    items,
  };
}

export function normalizePaymentStatus(
  value: unknown,
): PaymentStatusResult | null {
  const raw = unwrapRecord(value, "payment");
  if (!isRecord(raw)) return null;
  const orderNumber = readString(raw.orderNumber);
  if (!orderNumber) return null;
  return {
    orderId:
      readNullableString(raw.orderId) ?? readNullableString(raw.id),
    orderNumber,
    orderStatus: readOrderStatus(raw.orderStatus ?? raw.status),
    paymentStatus: readPaymentStatus(raw.paymentStatus),
    latestPayment: normalizeLatestPayment(raw.latestPayment),
  };
}

export function normalizeAccountOverview(value: unknown): AccountOverview | null {
  const raw = unwrapRecord(value, "account");
  if (!isRecord(raw)) return null;
  return {
    fullName: readString(raw.fullName),
    email: readString(raw.email),
    phone: readNullableString(raw.phone),
    recentOrders: normalizeOrdersResponse(raw.recentOrders),
    orderCount:
      readPositiveInteger(raw.orderCount) ?? (raw.orderCount === 0 ? 0 : null),
    paidCount:
      readPositiveInteger(raw.paidCount) ?? (raw.paidCount === 0 ? 0 : null),
    activeOrders:
      readPositiveInteger(raw.activeOrders) ??
      (raw.activeOrders === 0 ? 0 : null),
  };
}

export function getPaymentDisplayState(
  payment: Pick<
    PaymentStatusResult,
    "orderStatus" | "paymentStatus" | "latestPayment"
  >,
): PaymentDisplayState {
  const attempt = payment.latestPayment?.status;
  if (
    payment.paymentStatus === "paid" ||
    attempt === "succeeded" ||
    ["paid", "processing", "shipped", "delivered"].includes(payment.orderStatus)
  ) return "paid";
  if (payment.paymentStatus === "financial_review" || attempt === "manual_review") {
    return "financial_review";
  }
  if (
    payment.paymentStatus === "reverse_pending" ||
    attempt === "reverse_pending" ||
    attempt === "reverse_retry_pending"
  ) return "reverse_pending";
  if (payment.paymentStatus === "reversed" || attempt === "reversed") return "reversed";
  if (payment.orderStatus === "expired" || attempt === "expired") return "expired";
  if (
    payment.paymentStatus === "canceled" ||
    payment.orderStatus === "canceled" ||
    attempt === "canceled_confirmed"
  ) return "canceled";
  if (payment.paymentStatus === "failed" || attempt === "failed_confirmed") return "failed";
  return "processing";
}

export function isRetryablePayment(
  payment: Pick<
    PaymentStatusResult,
    "orderStatus" | "paymentStatus" | "latestPayment"
  >,
): boolean {
  const state = getPaymentDisplayState(payment);
  return (
    payment.orderStatus === "pending_payment" &&
    (state === "failed" || state === "canceled")
  );
}

export function sanitizeOrderNumber(value: string): string | null {
  const normalized = value.trim().slice(0, 50);
  return /^[A-Za-z0-9_-]+$/.test(normalized) ? normalized : null;
}

export async function getAccountOverview(): Promise<AccountOverview | null> {
  return normalizeAccountOverview(await apiServer<unknown>("account/overview"));
}

export async function getOrders(): Promise<OrderSummary[]> {
  return normalizeOrdersResponse(await apiServer<unknown>("orders"));
}

export async function getOrder(
  orderNumber: string,
): Promise<OrderDetail | null> {
  return normalizeOrderDetail(
    await apiServer<unknown>(`orders/${encodeURIComponent(orderNumber)}`),
  );
}

export async function getOrderPaymentStatus(
  orderNumber: string,
): Promise<PaymentStatusResult | null> {
  return normalizePaymentStatus(
    await apiServer<unknown>(
      `orders/${encodeURIComponent(orderNumber)}/payment-status`,
    ),
  );
}

export async function getOrderCheckoutSnapshot(
  orderNumber: string,
): Promise<CheckoutSnapshot | null> {
  return apiServer<CheckoutSnapshot>(
    `orders/${encodeURIComponent(orderNumber)}/checkout-snapshot`,
  );
}
