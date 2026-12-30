import { createHash } from 'node:crypto';
import type {
  CheckoutAddressDto,
  CheckoutItemDto,
  CheckoutRecipientDto,
  CreateCheckoutDto,
} from './dto/checkout.dto';
import type { ShippingMethodId } from './dto/shipping-method.dto';

export const CHECKOUT_CANONICAL_VERSION = 1 as const;

export interface CanonicalCheckoutPayload {
  canonicalVersion: typeof CHECKOUT_CANONICAL_VERSION;
  userId: string;
  acceptedQuoteId: string;
  acceptedQuoteHash: string;
  items: Array<{ productId: number; quantity: number }>;
  shippingMethod: ShippingMethodId;
  couponCode: string | null;
  recipient: {
    firstName: string;
    lastName: string;
    phone: string;
    email: string | null;
  };
  address: {
    province: string;
    city: string;
    address: string;
    postalCode: string;
    unit: string;
  };
  paymentProvider: 'sep' | 'zarinpal';
}

export function canonicalizeItems(
  items: ReadonlyArray<CheckoutItemDto>,
): Array<{ productId: number; quantity: number }> {
  const quantities = new Map<number, number>();
  for (const item of items) {
    quantities.set(
      item.productId,
      (quantities.get(item.productId) ?? 0) + item.quantity,
    );
  }
  return [...quantities]
    .sort(([left], [right]) => left - right)
    .map(([productId, quantity]) => ({ productId, quantity }));
}

export function canonicalizeCheckoutPayload(
  userId: string,
  input: CreateCheckoutDto,
): CanonicalCheckoutPayload {
  return {
    canonicalVersion: CHECKOUT_CANONICAL_VERSION,
    userId,
    acceptedQuoteId: input.acceptedQuoteId.toLowerCase(),
    acceptedQuoteHash: input.acceptedQuoteHash.toLowerCase(),
    items: canonicalizeItems(input.items),
    shippingMethod: input.shippingMethod,
    couponCode: normalizeCoupon(input.couponCode),
    recipient: normalizeRecipient(input.recipient),
    address: normalizeAddress(input.address),
    paymentProvider: input.paymentProvider,
  };
}

export function checkoutRequestHash(
  payload: CanonicalCheckoutPayload,
): string {
  // Version 1 preserves the digest produced before explicit schema-version
  // metadata was introduced. Persisting the version separately lets a future
  // version change normalization rules without breaking committed replays.
  switch (payload.canonicalVersion) {
    case 1: {
      const { canonicalVersion: _version, ...versionOnePayload } = payload;
      return sha256(stableJson(versionOnePayload));
    }
    default:
      throw new Error(`Unsupported checkout canonical version: ${String(payload.canonicalVersion)}`);
  }
}

export function checkoutQuoteRequestHash<T extends object & { canonicalVersion: number }>(
  payload: T,
): string {
  switch (payload.canonicalVersion) {
    case 1: {
      const { canonicalVersion: _version, ...versionOnePayload } = payload;
      return hashCanonicalValue(versionOnePayload);
    }
    default:
      throw new Error(
        `Unsupported checkout quote canonical version: ${String(payload.canonicalVersion)}`,
      );
  }
}

export function hashCanonicalValue(value: unknown): string {
  return sha256(stableJson(value));
}

export function normalizeCoupon(value: string | undefined): string | null {
  return value ? normalizeText(value).toUpperCase() : null;
}

function normalizeRecipient(recipient: CheckoutRecipientDto) {
  return {
    firstName: normalizeText(recipient.firstName),
    lastName: normalizeText(recipient.lastName),
    phone: recipient.phone.trim(),
    email: recipient.email?.trim().toLowerCase() || null,
  };
}

function normalizeAddress(address: CheckoutAddressDto) {
  return {
    province: normalizeText(address.province),
    city: normalizeText(address.city),
    address: normalizeText(address.address),
    postalCode: address.postalCode.trim(),
    unit: address.unit ? normalizeText(address.unit) : '',
  };
}

function normalizeText(value: string): string {
  return value.normalize('NFKC').trim().replace(/\s+/gu, ' ');
}

function sha256(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

function stableJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((entry) => stableJson(entry)).join(',')}]`;
  }
  const object = value as Record<string, unknown>;
  return `{${Object.keys(object)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${stableJson(object[key])}`)
    .join(',')}}`;
}
