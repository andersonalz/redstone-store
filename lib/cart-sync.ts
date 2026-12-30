export const CART_STORAGE_KEY = "redstone-cart";
export const CART_OWNER_STORAGE_KEY = "redstone-cart-owner-v1";
const CART_SYNC_KEY = "redstone-cart-sync-v1";
const CART_CHANNEL = "redstone-cart-v1";

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export type CartSyncMessage = {
  type: "cart-updated";
  sourceId: string;
  at: number;
};

export function cartOwnerToken(userId: string | null | undefined): string {
  const normalized = userId?.trim();
  return normalized ? `user:${normalized}` : "guest";
}

/**
 * Binds the legacy local cart slot to exactly one authenticated identity.
 * A cart that cannot be attributed safely is discarded rather than leaked
 * across accounts using the same Windows/browser profile. Guest legacy carts
 * are retained because they are explicitly anonymous.
 */
export function ensureCartOwner(
  userId: string | null | undefined,
  storage?: StorageLike,
): { owner: string; cleared: boolean } {
  if (typeof window === "undefined" && !storage) {
    return { owner: cartOwnerToken(userId), cleared: false };
  }
  const target = storage ?? window.localStorage;
  const owner = cartOwnerToken(userId);
  const existing = target.getItem(CART_OWNER_STORAGE_KEY);
  if (existing === owner) return { owner, cleared: false };

  // An unowned pre-patch cart is safe to retain only for an anonymous guest.
  if (existing === null && owner === "guest") {
    target.setItem(CART_OWNER_STORAGE_KEY, owner);
    return { owner, cleared: false };
  }

  const cleared = target.getItem(CART_STORAGE_KEY) !== null;
  target.removeItem(CART_STORAGE_KEY);
  target.setItem(CART_OWNER_STORAGE_KEY, owner);
  return { owner, cleared };
}

export function clearCartForLogout(storage?: StorageLike): void {
  if (typeof window === "undefined" && !storage) return;
  const target = storage ?? window.localStorage;
  target.removeItem(CART_STORAGE_KEY);
  target.setItem(CART_OWNER_STORAGE_KEY, "guest");
  if (!storage) announceCartChange();
}

function sourceId(): string {
  if (typeof window === "undefined") return "server";
  const key = "redstone-cart-source-id";
  const existing = window.sessionStorage.getItem(key);
  if (existing) return existing;
  const created = crypto.randomUUID();
  window.sessionStorage.setItem(key, created);
  return created;
}

export function announceCartChange(): void {
  if (typeof window === "undefined") return;
  const message: CartSyncMessage = {
    type: "cart-updated",
    sourceId: sourceId(),
    at: Date.now(),
  };
  try {
    window.localStorage.setItem(CART_SYNC_KEY, JSON.stringify(message));
  } catch {
    // Storage may be unavailable in privacy modes. BroadcastChannel remains a best-effort path.
  }
  if ("BroadcastChannel" in window) {
    const channel = new BroadcastChannel(CART_CHANNEL);
    channel.postMessage(message);
    channel.close();
  }
}

export function subscribeCartChanges(callback: () => void): () => void {
  if (typeof window === "undefined") return () => undefined;
  const ownSourceId = sourceId();
  const onStorage = (event: StorageEvent) => {
    if (event.key === CART_STORAGE_KEY || event.key === CART_OWNER_STORAGE_KEY) callback();
    if (event.key === CART_SYNC_KEY && event.newValue) {
      try {
        const message = JSON.parse(event.newValue) as Partial<CartSyncMessage>;
        if (message.type === "cart-updated" && message.sourceId !== ownSourceId) {
          callback();
        }
      } catch {
        callback();
      }
    }
  };
  window.addEventListener("storage", onStorage);

  const channel =
    "BroadcastChannel" in window ? new BroadcastChannel(CART_CHANNEL) : null;
  if (channel) {
    channel.onmessage = (event: MessageEvent<CartSyncMessage>) => {
      if (event.data?.type === "cart-updated" && event.data.sourceId !== ownSourceId) {
        callback();
      }
    };
  }

  return () => {
    window.removeEventListener("storage", onStorage);
    channel?.close();
  };
}
