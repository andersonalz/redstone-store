import type { CheckoutResponse } from "./checkout-api";
import type { CheckoutQuote } from "./checkout-flow";

export const CHECKOUT_SESSION_VERSION = 2 as const;
const CHECKOUT_SESSION_KEY = "redstone-checkout-session-v2";
const LEGACY_CHECKOUT_SESSION_KEY = "redstone-checkout-session-v1";
const SESSION_CLEAR_EVENT_KEY = "redstone-checkout-session-clear";
const SESSION_CLEAR_CHANNEL = "redstone-auth-session-v1";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export type CheckoutSessionItem = { productId: number; quantity: number };

export type CheckoutSession = {
  version: typeof CHECKOUT_SESSION_VERSION;
  userId: string;
  idempotencyKey: string;
  orderCreated: boolean;
  orderId?: string;
  orderNumber?: string;
  checkoutRequestHash?: string;
  acceptedQuoteId?: string;
  acceptedQuoteHash?: string;
  orderItems: CheckoutSessionItem[];
  reservationExpiresAt?: string;
  createdAt: string;
  quote?: CheckoutQuote;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isFutureDate(value: unknown, now: number): value is string {
  return typeof value === "string" && Number.isFinite(Date.parse(value)) && Date.parse(value) > now;
}

function readItems(value: unknown): CheckoutSessionItem[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((candidate) => {
    if (!isRecord(candidate)) return [];
    const productId = Number(candidate.productId);
    const quantity = Math.floor(Number(candidate.quantity));
    return Number.isSafeInteger(productId) && productId > 0 && Number.isSafeInteger(quantity) && quantity > 0
      ? [{ productId, quantity }]
      : [];
  });
}

function createSession(userId: string, createUuid: () => string, now: number): CheckoutSession {
  const idempotencyKey = createUuid().toLowerCase();
  if (!UUID.test(idempotencyKey)) throw new Error("INVALID_IDEMPOTENCY_KEY");
  return {
    version: CHECKOUT_SESSION_VERSION,
    userId,
    idempotencyKey,
    orderCreated: false,
    orderItems: [],
    createdAt: new Date(now).toISOString(),
  };
}

export function loadOrCreateCheckoutSession(
  storage: StorageLike,
  userId: string,
  createUuid: () => string,
  now = Date.now(),
): CheckoutSession {
  storage.removeItem(LEGACY_CHECKOUT_SESSION_KEY);
  try {
    const parsed = JSON.parse(storage.getItem(CHECKOUT_SESSION_KEY) ?? "null") as unknown;
    if (isRecord(parsed)) {
      const idempotencyKey =
        typeof parsed.idempotencyKey === "string" && UUID.test(parsed.idempotencyKey)
          ? parsed.idempotencyKey.toLowerCase()
          : null;
      const createdAt =
        typeof parsed.createdAt === "string" && Number.isFinite(Date.parse(parsed.createdAt))
          ? parsed.createdAt
          : null;
      const validBase =
        parsed.version === CHECKOUT_SESSION_VERSION &&
        parsed.userId === userId &&
        idempotencyKey !== null &&
        createdAt !== null;
      const committedFieldsValid =
        parsed.orderCreated !== true ||
        (
          typeof parsed.orderId === "string" && UUID.test(parsed.orderId) &&
          typeof parsed.orderNumber === "string" && parsed.orderNumber.length > 0 &&
          typeof parsed.checkoutRequestHash === "string" && /^[0-9a-f]{64}$/i.test(parsed.checkoutRequestHash) &&
          typeof parsed.acceptedQuoteId === "string" && UUID.test(parsed.acceptedQuoteId) &&
          typeof parsed.acceptedQuoteHash === "string" && /^[0-9a-f]{64}$/i.test(parsed.acceptedQuoteHash) &&
          isFutureDate(parsed.reservationExpiresAt, now) &&
          readItems(parsed.orderItems).length > 0
        );
      if (validBase && committedFieldsValid) {
        return {
          version: CHECKOUT_SESSION_VERSION,
          userId,
          idempotencyKey: idempotencyKey!,
          orderCreated: parsed.orderCreated === true,
          ...(typeof parsed.orderId === "string" && UUID.test(parsed.orderId) ? { orderId: parsed.orderId } : {}),
          ...(typeof parsed.orderNumber === "string" ? { orderNumber: parsed.orderNumber } : {}),
          ...(typeof parsed.checkoutRequestHash === "string" ? { checkoutRequestHash: parsed.checkoutRequestHash } : {}),
          ...(typeof parsed.acceptedQuoteId === "string" && UUID.test(parsed.acceptedQuoteId) ? { acceptedQuoteId: parsed.acceptedQuoteId } : {}),
          ...(typeof parsed.acceptedQuoteHash === "string" ? { acceptedQuoteHash: parsed.acceptedQuoteHash } : {}),
          orderItems: readItems(parsed.orderItems),
          ...(typeof parsed.reservationExpiresAt === "string" ? { reservationExpiresAt: parsed.reservationExpiresAt } : {}),
          createdAt: createdAt!,
          ...(isRecord(parsed.quote) ? { quote: parsed.quote as CheckoutQuote } : {}),
        };
      }
    }
  } catch {
    // Corrupt or cross-user browser state is discarded below.
  }

  storage.removeItem(CHECKOUT_SESSION_KEY);
  const created = createSession(userId, createUuid, now);
  storage.setItem(CHECKOUT_SESSION_KEY, JSON.stringify(created));
  return created;
}

export function rememberCheckoutOrder(
  storage: StorageLike,
  session: CheckoutSession,
  response: CheckoutResponse,
  quote: CheckoutQuote,
): CheckoutSession {
  const next: CheckoutSession = {
    ...session,
    version: CHECKOUT_SESSION_VERSION,
    orderCreated: true,
    orderId: response.orderId,
    orderNumber: response.orderNumber,
    checkoutRequestHash: response.checkoutRequestHash,
    acceptedQuoteId: quote.quoteId,
    acceptedQuoteHash: quote.quoteHash,
    orderItems: response.items.map((item: { productId: number; quantity: number }) => ({
      productId: item.productId,
      quantity: item.quantity,
    })),
    reservationExpiresAt: response.reservationExpiresAt,
    quote,
  };
  storage.setItem(CHECKOUT_SESSION_KEY, JSON.stringify(next));
  return next;
}

export function clearCheckoutSession(storage?: StorageLike): void {
  const target = storage ?? (typeof window === "undefined" ? undefined : window.sessionStorage);
  target?.removeItem(CHECKOUT_SESSION_KEY);
  target?.removeItem(LEGACY_CHECKOUT_SESSION_KEY);
}

export function getRememberedCheckoutOrderId(orderNumber: string, storage?: StorageLike): string | null {
  const target = storage ?? (typeof window === "undefined" ? undefined : window.sessionStorage);
  if (!target) return null;
  try {
    const parsed = JSON.parse(target.getItem(CHECKOUT_SESSION_KEY) ?? "null") as Partial<CheckoutSession> | null;
    return parsed?.version === CHECKOUT_SESSION_VERSION && parsed.orderNumber === orderNumber && typeof parsed.orderId === "string" && UUID.test(parsed.orderId)
      ? parsed.orderId
      : null;
  } catch {
    return null;
  }
}

export function clearRememberedCheckoutOrder(orderNumber: string, storage?: StorageLike): boolean {
  const target = storage ?? (typeof window === "undefined" ? undefined : window.sessionStorage);
  if (!target) return false;
  try {
    const parsed = JSON.parse(target.getItem(CHECKOUT_SESSION_KEY) ?? "null") as Partial<CheckoutSession> | null;
    if (parsed?.version !== CHECKOUT_SESSION_VERSION || parsed.orderCreated !== true || parsed.orderNumber !== orderNumber) return false;
    clearCheckoutSession(target);
    return true;
  } catch {
    return false;
  }
}

export function announceCheckoutSessionClear(): void {
  if (typeof window === "undefined") return;
  clearCheckoutSession(window.sessionStorage);
  const message = JSON.stringify({ type: "clear-checkout-session", at: Date.now() });
  try { window.localStorage.setItem(SESSION_CLEAR_EVENT_KEY, message); } catch {}
  if ("BroadcastChannel" in window) {
    const channel = new BroadcastChannel(SESSION_CLEAR_CHANNEL);
    channel.postMessage({ type: "clear-checkout-session" });
    channel.close();
  }
}

export function subscribeCheckoutSessionClear(): () => void {
  if (typeof window === "undefined") return () => undefined;
  const clear = () => clearCheckoutSession(window.sessionStorage);
  const onStorage = (event: StorageEvent) => {
    if (event.key === SESSION_CLEAR_EVENT_KEY) clear();
  };
  window.addEventListener("storage", onStorage);
  const channel = "BroadcastChannel" in window ? new BroadcastChannel(SESSION_CLEAR_CHANNEL) : null;
  if (channel) channel.onmessage = clear;
  return () => {
    window.removeEventListener("storage", onStorage);
    channel?.close();
  };
}
