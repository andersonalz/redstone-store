import {
  announceCartChange,
  CART_OWNER_STORAGE_KEY,
  CART_STORAGE_KEY,
  cartOwnerToken,
} from "./cart-sync";

export type StoredCartItem = { productId: number; quantity: number };
export type PurchasedCartItem = { productId: number; quantity: number };

export type CartSettlementResult = {
  applied: boolean;
  remaining: StoredCartItem[];
};

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const MARKER_PREFIX = "redstone-cart-settlement-v1";
const LEASE_PREFIX = "redstone-cart-settlement-lease-v1";

function readStoredCart(storage: StorageLike): StoredCartItem[] {
  try {
    const raw = JSON.parse(storage.getItem(CART_STORAGE_KEY) ?? "[]") as unknown;
    if (!Array.isArray(raw)) return [];
    const merged = new Map<number, number>();
    for (const candidate of raw) {
      if (!candidate || typeof candidate !== "object") continue;
      const item = candidate as Partial<StoredCartItem>;
      const productId = Number(item.productId);
      const quantity = Math.floor(Number(item.quantity));
      if (!Number.isSafeInteger(productId) || productId < 1) continue;
      if (!Number.isSafeInteger(quantity) || quantity < 1) continue;
      merged.set(productId, Math.min(100, (merged.get(productId) ?? 0) + quantity));
    }
    return [...merged].map(([productId, quantity]) => ({ productId, quantity }));
  } catch {
    return [];
  }
}

export function normalizePurchased(items: PurchasedCartItem[]): Map<number, number> {
  const purchased = new Map<number, number>();
  for (const item of items) {
    const productId = Number(item.productId);
    const quantity = Math.floor(Number(item.quantity));
    if (!Number.isSafeInteger(productId) || productId < 1) continue;
    if (!Number.isSafeInteger(quantity) || quantity < 1) continue;
    purchased.set(productId, (purchased.get(productId) ?? 0) + quantity);
  }
  return purchased;
}

export function calculateRemainingCart(
  current: StoredCartItem[],
  purchasedItems: PurchasedCartItem[],
): StoredCartItem[] {
  const purchased = normalizePurchased(purchasedItems);
  return current.flatMap((item) => {
    const purchasedQuantity = purchased.get(item.productId) ?? 0;
    const remainingQuantity = Math.max(0, item.quantity - purchasedQuantity);
    return remainingQuantity > 0
      ? [{ productId: item.productId, quantity: remainingQuantity }]
      : [];
  });
}

function settlementKey(userId: string, orderId: string): string {
  return `${MARKER_PREFIX}:${userId}:${orderId}`;
}

function leaseKey(userId: string, orderId: string): string {
  return `${LEASE_PREFIX}:${userId}:${orderId}`;
}

async function pause(ms: number): Promise<void> {
  await new Promise((resolve) => window.setTimeout(resolve, ms));
}

async function withStorageLease<T>(
  storage: StorageLike,
  userId: string,
  orderId: string,
  action: () => Promise<T> | T,
): Promise<T> {
  const key = leaseKey(userId, orderId);
  const token = crypto.randomUUID();
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    const now = Date.now();
    let occupied = false;
    try {
      const current = JSON.parse(storage.getItem(key) ?? "null") as {
        token?: string;
        expiresAt?: number;
      } | null;
      occupied = Boolean(current?.token && Number(current.expiresAt) > now);
    } catch {
      occupied = false;
    }
    if (!occupied) {
      storage.setItem(key, JSON.stringify({ token, expiresAt: now + 2_000 }));
      await pause(24 + Math.floor(Math.random() * 24));
      try {
        const current = JSON.parse(storage.getItem(key) ?? "null") as {
          token?: string;
        } | null;
        if (current?.token === token) {
          try {
            return await action();
          } finally {
            try {
              const latest = JSON.parse(storage.getItem(key) ?? "null") as {
                token?: string;
              } | null;
              if (latest?.token === token) storage.removeItem(key);
            } catch {
              storage.removeItem(key);
            }
          }
        }
      } catch {
        // Another tab won the lease. Retry until the deadline.
      }
    }
    await pause(30 + Math.floor(Math.random() * 40));
  }
  throw new Error("CART_SETTLEMENT_LOCK_TIMEOUT");
}

async function withSettlementLock<T>(
  storage: StorageLike,
  userId: string,
  orderId: string,
  action: () => Promise<T> | T,
): Promise<T> {
  if (typeof window === "undefined") return action();
  const lockName = `redstone-cart-settlement:${userId}:${orderId}`;
  const manager = typeof navigator !== "undefined" ? navigator.locks : undefined;
  if (manager) return manager.request(lockName, { mode: "exclusive" }, action);
  return withStorageLease(storage, userId, orderId, action);
}

export async function settlePaidOrderCart(input: {
  storage?: StorageLike;
  userId: string;
  orderId: string;
  items: PurchasedCartItem[];
}): Promise<CartSettlementResult> {
  if (typeof window === "undefined" && !input.storage) {
    return { applied: false, remaining: [] };
  }
  const storage = input.storage ?? window.localStorage;
  const marker = settlementKey(input.userId, input.orderId);

  return withSettlementLock(storage, input.userId, input.orderId, () => {
    const current = readStoredCart(storage);
    if (storage.getItem(CART_OWNER_STORAGE_KEY) !== cartOwnerToken(input.userId)) {
      return { applied: false, remaining: current };
    }
    if (storage.getItem(marker)) return { applied: false, remaining: current };

    const purchased = normalizePurchased(input.items);
    const remaining = calculateRemainingCart(current, input.items);

    storage.setItem(CART_STORAGE_KEY, JSON.stringify(remaining));
    storage.setItem(
      marker,
      JSON.stringify({
        version: 1,
        userId: input.userId,
        orderId: input.orderId,
        settledAt: new Date().toISOString(),
        items: [...purchased].map(([productId, quantity]) => ({ productId, quantity })),
      }),
    );
    announceCartChange();
    return { applied: true, remaining };
  });
}

export function hasSettledPaidOrder(
  storage: StorageLike,
  userId: string,
  orderId: string,
): boolean {
  return Boolean(storage.getItem(settlementKey(userId, orderId)));
}
