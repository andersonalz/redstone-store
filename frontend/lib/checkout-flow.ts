import type { components } from "./generated/api-schema";

export type CheckoutQuote = components["schemas"]["CheckoutQuoteDto"];
type ShippingMethodContract =
  components["schemas"]["ShippingMethodOptionDto"];
export type ShippingMethod = ShippingMethodContract & {
  description: string;
  isDefault: boolean;
};

export type { CheckoutSession } from "./checkout-session";
export {
  clearCheckoutSession,
  clearRememberedCheckoutOrder,
  getRememberedCheckoutOrderId,
  loadOrCreateCheckoutSession,
  rememberCheckoutOrder,
} from "./checkout-session";

export type GatewayRedirect = {
  method: "GET" | "POST";
  url: string;
  fields: Record<string, string>;
};

type SubmissionLock = { current: boolean };


export function tryAcquireCheckoutSubmission(lock: SubmissionLock): boolean {
  if (lock.current) return false;
  lock.current = true;
  return true;
}

export function releaseCheckoutSubmission(lock: SubmissionLock): void {
  lock.current = false;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function finiteMoney(value: unknown): number | null {
  const parsed =
    typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  return typeof parsed === "number" && Number.isFinite(parsed) && parsed >= 0
    ? parsed
    : null;
}

function readQuote(value: unknown): CheckoutQuote | undefined {
  if (!isRecord(value)) return undefined;
  const subtotalToman = finiteMoney(value.subtotalToman);
  const shippingToman = finiteMoney(value.shippingToman);
  const discountToman = finiteMoney(value.discountToman);
  const totalToman = finiteMoney(value.totalToman);
  return subtotalToman !== null &&
    shippingToman !== null &&
    discountToman !== null &&
    totalToman !== null
    ? ({
        ...value,
        subtotalToman,
        shippingToman,
        discountToman,
        totalToman,
      } as CheckoutQuote)
    : undefined;
}

function readString(record: Record<string, unknown>, keys: string[]): string {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return "";
}

export function normalizeShippingMethods(raw: unknown): ShippingMethod[] {
  const source = Array.isArray(raw)
    ? raw
    : isRecord(raw) && Array.isArray(raw.shippingMethods)
      ? raw.shippingMethods
      : isRecord(raw) && Array.isArray(raw.methods)
        ? raw.methods
        : isRecord(raw) && Array.isArray(raw.data)
          ? raw.data
          : [];

  const unique = new Map<string, ShippingMethod>();
  for (const value of source) {
    if (!isRecord(value)) continue;
    const id = readString(value, ["id", "code", "method"]);
    const label = readString(value, ["label", "title", "name"]);
    if (
      (id !== "post" && id !== "tipax") ||
      !label ||
      unique.has(id)
    ) {
      continue;
    }
    if (value.enabled !== true) continue;
    const estimatedDaysMin = finiteMoney(value.estimatedDaysMin);
    const estimatedDaysMax = finiteMoney(value.estimatedDaysMax);
    if (
      estimatedDaysMin === null ||
      estimatedDaysMax === null ||
      estimatedDaysMin < 1 ||
      estimatedDaysMax < estimatedDaysMin
    ) {
      continue;
    }
    const priceToman =
      finiteMoney(value.priceToman) ??
      finiteMoney(value.shippingToman) ??
      finiteMoney(value.costToman);
    if (priceToman === null) continue;
    unique.set(id, {
      id,
      label,
      priceToman,
      enabled: true,
      estimatedDaysMin,
      estimatedDaysMax,
      description: `تحویل معمولاً بین ${estimatedDaysMin.toLocaleString("fa-IR")} تا ${estimatedDaysMax.toLocaleString("fa-IR")} روز کاری`,
      isDefault: unique.size === 0,
    });
  }

  const methods = [...unique.values()];
  if (methods.length === 0) {
    throw new Error("SHIPPING_METHODS_UNAVAILABLE");
  }
  return methods;
}

export function quotesEqual(
  first: CheckoutQuote | null,
  second: CheckoutQuote | null,
): boolean {
  return Boolean(
    first &&
      second &&
      first.subtotalToman === second.subtotalToman &&
      first.shippingToman === second.shippingToman &&
      first.discountToman === second.discountToman &&
      first.totalToman === second.totalToman &&
      (typeof first.quoteHash !== "string" ||
        typeof second.quoteHash !== "string" ||
        first.quoteHash === second.quoteHash),
  );
}

export function currentQuoteFromError(error: unknown): CheckoutQuote | null {
  if (!isRecord(error)) return null;
  const body = isRecord(error.body) ? error.body : error;
  return readQuote(body.currentQuote) ?? null;
}

export function extractCheckoutOrderId(response: { orderId?: unknown }): string {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  if (typeof response.orderId === "string" && uuid.test(response.orderId)) {
    return response.orderId;
  }
  throw new Error("CHECKOUT_ORDER_ID_MISSING");
}

export function normalizeGatewayRedirect(raw: unknown): GatewayRedirect {
  if (!isRecord(raw)) throw new Error("INVALID_GATEWAY_REDIRECT");
  const method = String(raw.method ?? "").toUpperCase();
  const url = typeof raw.url === "string" ? raw.url.trim() : "";
  if ((method !== "GET" && method !== "POST") || !url) {
    throw new Error("INVALID_GATEWAY_REDIRECT");
  }
  const fields: Record<string, string> = {};
  if (isRecord(raw.fields)) {
    for (const [key, value] of Object.entries(raw.fields)) {
      if (typeof value === "string") fields[key] = value;
    }
  }
  return { method, url, fields };
}

function findErrorCode(value: unknown): string {
  if (!isRecord(value)) return "";
  if (typeof value.code === "string") return value.code.toUpperCase();
  if (
    typeof value.error === "string" &&
    /^[A-Z][A-Z0-9_]+$/.test(value.error)
  ) {
    return value.error.toUpperCase();
  }
  for (const key of ["error", "response", "body"]) {
    const nested = findErrorCode(value[key]);
    if (nested) return nested;
  }
  return "";
}

export function checkoutErrorMessage(error: unknown): string {
  const record = isRecord(error) ? error : {};
  const rawMessage =
    typeof record.message === "string" ? record.message.trim() : "";
  const code =
    findErrorCode(record.body ?? record) ||
    (/^[A-Z][A-Z0-9_]+$/.test(rawMessage) ? rawMessage : "");
  const status =
    typeof record.status === "number" ? record.status : undefined;

  if (
    ["PRICE_CHANGED", "QUOTE_CHANGED", "ORDER_TOTAL_CHANGED"].includes(code)
  ) {
    return "قیمت تغییر کرده است. مبلغ جدید را بررسی و دوباره تأیید کنید.";
  }
  if (
    ["INSUFFICIENT_STOCK", "PRODUCT_NOT_AVAILABLE"].includes(code)
  ) {
    return "موجودی یک یا چند محصول کافی نیست. سبد خرید را به‌روز کنید.";
  }
  if (["INVALID_COUPON", "COUPON_NOT_FOUND"].includes(code)) {
    return "کد تخفیف معتبر نیست یا دیگر قابل استفاده نیست.";
  }
  if (code === "QUOTE_EXPIRED") {
    return "مهلت قیمت قبلی تمام شده است. مبلغ جدید را بررسی و دوباره تأیید کنید.";
  }
  if (["RESERVATION_EXPIRED", "ORDER_EXPIRED"].includes(code)) {
    return "مهلت رزرو سفارش منقضی شده است. سبد را دوباره بررسی کنید.";
  }
  if (
    ["DUPLICATE_ORDER", "IDEMPOTENCY_CONFLICT", "ORDER_ALREADY_EXISTS"].includes(
      code,
    )
  ) {
    return "این سفارش قبلاً ثبت شده است؛ سفارش تکراری ایجاد نشد.";
  }
  if (
    status === 502 ||
    status === 503 ||
    status === 504 ||
    code.startsWith("SEP_") ||
    code.startsWith("ZARINPAL_") ||
    [
      "GATEWAY_UNAVAILABLE",
      "INVALID_GATEWAY_URL",
      "INVALID_GATEWAY_REDIRECT",
      "CHECKOUT_ORDER_ID_MISSING",
    ].includes(code)
  ) {
    return "درگاه پرداخت در دسترس نیست. سفارش شما ثبت شده و می‌توانید دوباره تلاش کنید.";
  }
  if (status === 401) {
    return "برای ادامه پرداخت وارد حساب کاربری شوید.";
  }

  return rawMessage || "ثبت سفارش انجام نشد. دوباره تلاش کنید.";
}
