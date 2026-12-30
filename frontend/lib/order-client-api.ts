import { apiClient } from "./api-client";
import type { components } from "./generated/api-schema";

export type ClientPaymentStatus = components["schemas"]["OrderPaymentStatusDto"];

export function getClientOrderPaymentStatus(
  orderNumber: string,
  signal?: AbortSignal,
): Promise<ClientPaymentStatus> {
  return apiClient<ClientPaymentStatus>(
    `orders/${encodeURIComponent(orderNumber)}/payment-status`,
    { cache: "no-store", signal },
  );
}

export function isPaymentObservationState(payment: ClientPaymentStatus): boolean {
  const attempt = payment.latestPayment?.status;
  return (
    payment.paymentStatus === "financial_review" ||
    payment.paymentStatus === "reverse_pending" ||
    payment.orderStatus === "payment_resolution_required" ||
    [
      "created",
      "token_requesting",
      "callback_received",
      "verify_pending",
      "verifying",
      "verify_retry_pending",
      "reverse_pending",
      "reverse_retry_pending",
      "manual_review",
    ].includes(String(attempt ?? ""))
  );
}

export function canStartPayment(payment: ClientPaymentStatus): boolean {
  return (
    payment.orderStatus === "pending_payment" &&
    payment.paymentStatus === "pending" &&
    !payment.latestPayment
  );
}

export function isPaymentCancellationBlocked(payment: ClientPaymentStatus): boolean {
  const attempt = payment.latestPayment?.status;
  if (payment.orderStatus !== "pending_payment") return true;
  if (["paid", "financial_review", "reverse_pending", "reversed", "refunded"].includes(payment.paymentStatus)) {
    return true;
  }
  return [
    "token_requesting",
    "token_ready",
    "redirected",
    "callback_received",
    "verify_pending",
    "verifying",
    "verify_retry_pending",
    "succeeded",
    "reverse_pending",
    "reverse_retry_pending",
    "reversed",
    "manual_review",
  ].includes(String(attempt ?? ""));
}

export function canExplicitlyRetryPayment(payment: ClientPaymentStatus): boolean {
  const attempt = payment.latestPayment?.status;
  return (
    payment.orderStatus === "pending_payment" &&
    (payment.paymentStatus === "failed" ||
      payment.paymentStatus === "canceled" ||
      attempt === "failed_confirmed" ||
      attempt === "canceled_confirmed" ||
      attempt === "expired")
  );
}

export function isPaymentTerminalForResult(payment: ClientPaymentStatus): boolean {
  return (
    payment.paymentStatus === "paid" ||
    payment.paymentStatus === "financial_review" ||
    payment.paymentStatus === "reverse_pending" ||
    payment.paymentStatus === "reversed" ||
    payment.paymentStatus === "refunded" ||
    ["paid", "processing", "shipped", "delivered", "canceled", "expired", "refunded"].includes(
      payment.orderStatus,
    )
  );
}
