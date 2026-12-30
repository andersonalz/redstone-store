import { apiClient } from "./api-client";
import type { components } from "./generated/api-schema";
import {
  normalizeShippingMethods,
  type CheckoutQuote,
  type ShippingMethod,
} from "./checkout-flow";

export type CheckoutItemInput =
  components["schemas"]["CheckoutItemDto"];
export type CheckoutQuoteInput =
  components["schemas"]["CheckoutQuoteRequestDto"];
export type CheckoutRecipientInput =
  components["schemas"]["CheckoutRecipientDto"];
export type CheckoutAddressInput =
  components["schemas"]["CheckoutAddressDto"];
export type CreateCheckoutInput =
  components["schemas"]["CreateCheckoutDto"];
export type CheckoutResponse =
  components["schemas"]["CheckoutResponseDto"];
export type CancelForRecheckoutResponse =
  components["schemas"]["CancelForRecheckoutResponseDto"];
type ShippingMethodsResponse =
  components["schemas"]["ShippingMethodsResponseDto"];

export async function getShippingMethods(): Promise<ShippingMethod[]> {
  const response = await apiClient<ShippingMethodsResponse>(
    "checkout/shipping-methods",
  );
  return normalizeShippingMethods(response);
}

export function getCheckoutQuote(
  input: CheckoutQuoteInput,
  signal?: AbortSignal,
): Promise<CheckoutQuote> {
  return apiClient<CheckoutQuote>("checkout/quote", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
    signal,
  });
}

export function createCheckout(
  input: CreateCheckoutInput,
): Promise<CheckoutResponse> {
  return apiClient<CheckoutResponse>("checkout", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export function getCheckoutSnapshot(
  orderNumber: string,
  signal?: AbortSignal,
): Promise<CheckoutResponse> {
  return apiClient<CheckoutResponse>(
    `orders/${encodeURIComponent(orderNumber)}/checkout-snapshot`,
    { cache: "no-store", signal },
  );
}

export function cancelForRecheckout(
  orderId: string,
): Promise<CancelForRecheckoutResponse> {
  return apiClient<CancelForRecheckoutResponse>(
    `orders/${encodeURIComponent(orderId)}/cancel-for-recheckout`,
    { method: "POST" },
  );
}
