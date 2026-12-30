import { ApiError, apiClient, apiFetch } from "./api-client";
import type { ProductColor, ProductResponse } from "./api-contracts";

export type AdminOrderStatus =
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

export type AdminReturnStatus =
  | "submitted"
  | "approved"
  | "rejected"
  | "received"
  | "refund_pending"
  | "refund_failed"
  | "canceled"
  | "refunded";

export type AdminPaymentAttemptStatus =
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

export type AdminOverviewDto = {
  metrics: {
    totalOrders: number;
    paidRevenueToman: string;
    pendingPaymentOrders: number;
    processingOrders: number;
    shippedOrders: number;
    failedPayments: number;
    openReturns: number;
    lowStockProducts: number;
  };
  orders: Array<{
    id: string;
    orderNumber: string;
    status: AdminOrderStatus;
    paymentStatus: "pending" | "paid" | "failed" | "canceled" | "reverse_pending" | "reversed" | "financial_review" | "refund_pending" | "refunded";
    recipientName: string;
    phone: string;
    totalToman: string;
    createdAt: string;
    carrier: string | null;
    trackingCode: string | null;
    shippedAt: string | null;
  }>;
  products: Array<{
    mainImage?: string | null;
    id: number;
    sku: string;
    title: string;
    priceToman: number;
    stock: number;
    reservedStock: number;
    availableStock: number;
    published: boolean;
    categoryLabel: string;
  }>;
};

export type AdminReturn = {
  id: string;
  orderNumber: string;
  recipientName: string;
  kind: string;
  reason: string;
  status: AdminReturnStatus;
  adminNote: string | null;
  refundReference: string | null;
  refundAmountRial: string | null;
  refundRequestedAt: string | null;
  refundedAt: string | null;
  refundFailedAt: string | null;
  refundError: string | null;
  inventoryRestoredAt: string | null;
  createdAt: string;
  updatedAt: string;
  allowedTransitions: AdminReturnStatus[];
};

export type UpdateOrderTransition = {
  status:
    | "canceled"
    | "expired"
    | "processing"
    | "shipped"
    | "delivered"
    | "refund_pending"
    | "refunded";
  carrier?: string;
  trackingCode?: string;
  shippedAt?: string;
};

export const ORDER_TRANSITIONS: Readonly<
  Partial<Record<AdminOrderStatus, readonly UpdateOrderTransition["status"][]>>
> = {
  pending_payment: ["canceled", "expired"],
  paid: ["processing"],
  processing: ["shipped"],
  shipped: ["delivered"],
  refund_pending: [],
};

export function allowedOrderTransitions(status: AdminOrderStatus) {
  return ORDER_TRANSITIONS[status] ?? [];
}

export async function getAdminOverview(): Promise<AdminOverviewDto> {
  return apiClient<AdminOverviewDto>("admin/overview", { cache: "no-store" });
}

export type AdminPaymentAttempt = {
  id: string;
  orderNumber: string;
  attemptNumber: number;
  provider: string;
  amountRial: string;
  status: AdminPaymentAttemptStatus;
  referenceNumber: string | null;
  rrn: string | null;
  traceNumber: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  createdAt: string;
  paidAt: string | null;
};

export async function getAdminPayments(): Promise<AdminPaymentAttempt[]> {
  const response = await apiClient<{ payments: AdminPaymentAttempt[] }>(
    "admin/payments",
    { cache: "no-store" },
  );
  return response.payments;
}

export async function getAdminReturns(): Promise<AdminReturn[]> {
  const response = await apiClient<{ returns: AdminReturn[] }>(
    "admin/returns",
    { cache: "no-store" },
  );
  return response.returns;
}

export type AdminProduct = ProductResponse;

export type AdminCategory = { key: string; label: string };

export async function getAdminCategories(): Promise<AdminCategory[]> {
  return apiClient<AdminCategory[]>("admin/categories", { cache: "no-store" });
}

export type AdminProductInput = {
  slug: string;
  sku: string;
  title: string;
  subtitle?: string;
  description?: string;
  category: string;
  categoryLabel: string;
  priceToman: number;
  compareAtPriceToman?: number | null;
  rating?: number;
  reviews?: number;
  pieces?: number;
  minutes?: number;
  timeLabel?: string;
  ageLabel?: string;
  difficulty: string;
  badge?: string | null;
  imagePosition?: string;
  mechanical?: boolean;
  giftSuitable?: boolean;
  stock?: number;
  dimensions?: string;
  images?: string[];
  colors?: ProductColor[];
  published?: boolean;
};

export type ProductImageUpload = {
  url: string;
  filename: string;
  mimeType: string;
  size: number;
};

export async function uploadAdminProductImages(
  files: File[],
  onProgress: (percent: number) => void,
): Promise<ProductImageUpload[]> {
  const form = new FormData();
  files.forEach((file) => form.append("files", file));

  const response = await apiFetch("admin/uploads/products", { method: "POST" }, { form, onProgress });
  const body = await response.json().catch(() => null) as {
    uploads?: ProductImageUpload[];
    message?: string | string[];
    error?: string;
  } | null;
  if (!response.ok) {
    const message = Array.isArray(body?.message) ? body.message.join("، ") : body?.message;
    throw new ApiError(response.status, message ?? body?.error ?? "آپلود تصویر انجام نشد.", body);
  }
  return body?.uploads ?? [];
}

export async function getAdminProduct(id: number): Promise<AdminProduct> {
  return apiClient<AdminProduct>(`admin/products/${id}`, { cache: "no-store" });
}

export async function createAdminProduct(body: AdminProductInput): Promise<AdminProduct> {
  return apiClient<AdminProduct>("admin/products", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

export async function updateAdminProduct(
  id: number,
  body: Partial<AdminProductInput> & { expectedUpdatedAt?: string },
): Promise<AdminProduct> {
  return apiClient<AdminProduct>(`admin/products/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

export async function archiveAdminProduct(id: number): Promise<{ ok: true }> {
  return apiClient<{ ok: true }>(`admin/products/${id}`, {
    method: "DELETE",
  });
}

export async function transitionAdminOrder(id: string, body: UpdateOrderTransition) {
  return apiClient<{
    ok: true;
    oldStatus: AdminOrderStatus;
    newStatus: AdminOrderStatus;
    orderId: string;
    orderNumber: string;
  }>(`admin/orders/${encodeURIComponent(id)}/status`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

export async function updateAdminReturn(
  id: string,
  body: {
    status: AdminReturnStatus;
    adminNote?: string | null;
    refundReference?: string | null;
    refundAmountRial?: string | null;
    refundError?: string | null;
  },
) {
  return apiClient<AdminReturn>(`admin/returns/${encodeURIComponent(id)}/status`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}


export type AdminFinancialReview = {
  id: string;
  paymentTransactionId: string;
  paymentIntentId: string;
  orderId: string;
  status: "open" | "resolved";
  reason: string;
  details: unknown | null;
  resolution: string | null;
  resolutionNote: string | null;
  resolvedBy: string | null;
  resolvedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export async function getAdminFinancialReviews(): Promise<AdminFinancialReview[]> {
  const response = await apiClient<unknown>("admin/financial-reviews", { cache: "no-store" });
  if (!Array.isArray(response)) throw new ApiError(502, "پاسخ سرویس بررسی مالی معتبر نیست.");
  return response as AdminFinancialReview[];
}

export function reconcileAdminPayment(id: string): Promise<{ ok: true }> {
  return apiClient<{ ok: true }>(`admin/payments/${encodeURIComponent(id)}/reconcile`, { method: "POST" });
}

export function reverseAdminPayment(id: string): Promise<{ ok: true; outcome: string }> {
  return apiClient<{ ok: true; outcome: string }>(`admin/payments/${encodeURIComponent(id)}/reverse`, { method: "POST" });
}

export function resolveAdminFinancialReview(
  id: string,
  body: { resolution: "paid" | "reversed" | "no_charge_confirmed"; note: string },
): Promise<AdminFinancialReview> {
  return apiClient<AdminFinancialReview>(`admin/financial-reviews/${encodeURIComponent(id)}/resolve`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}
