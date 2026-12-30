"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { apiClient } from "@/lib/api-client";
import type { Product } from "@/lib/catalog";
import { getProductsForCart } from "@/lib/catalog";
import { getCurrentUser } from "@/lib/auth-api";
import {
  hydrateCartLines,
  isCartLinePurchasable,
  type CartLine,
  type StoredCartLine,
} from "@/lib/cart-hydration";
import {
  announceCartChange,
  CART_STORAGE_KEY,
  CART_OWNER_STORAGE_KEY,
  cartOwnerToken,
  ensureCartOwner,
  subscribeCartChanges,
} from "@/lib/cart-sync";
import {
  settlePaidOrderCart,
  type PurchasedCartItem,
} from "@/lib/cart-settlement";

export type { CartLine } from "@/lib/cart-hydration";

type StoreContextValue = {
  cart: CartLine[];
  cartCount: number;
  cartTotal: number;
  cartCanCheckout: boolean;
  cartSyncError: string;
  hydrated: boolean;
  drawerOpen: boolean;
  wishlist: number[];
  addToCart: (product: Product, quantity?: number) => void;
  clearCart: () => void;
  removeFromCart: (productId: number) => void;
  changeQuantity: (productId: number, quantity: number) => void;
  refreshCart: () => Promise<void>;
  settlePaidOrder: (
    userId: string,
    orderId: string,
    items: PurchasedCartItem[],
  ) => Promise<boolean>;
  toggleWishlist: (productId: number) => void;
  setDrawerOpen: (open: boolean) => void;
};

const StoreContext = createContext<StoreContextValue | null>(null);

function persistCart(cart: CartLine[], announce = true) {
  if (typeof window === "undefined") return;
  localStorage.setItem(
    CART_STORAGE_KEY,
    JSON.stringify(cart.map(({ productId, quantity }) => ({ productId, quantity }))),
  );
  if (announce) announceCartChange();
}

function persistWishlist(wishlist: number[]) {
  if (typeof window === "undefined") return;
  localStorage.setItem("redstone-wishlist", JSON.stringify(wishlist));
}

export function StoreProvider({ children }: { children: React.ReactNode }) {
  const [cart, setCart] = useState<CartLine[]>([]);
  const [wishlist, setWishlist] = useState<number[]>([]);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [hydrated, setHydrated] = useState(false);
  const [cartSyncError, setCartSyncError] = useState("");
  const [observationUserId, setObservationUserId] = useState<string | null>(null);
  const [observationRetry, setObservationRetry] = useState(0);
  const observationQueue = useRef<Promise<void>>(Promise.resolve());
  const externalSyncRunning = useRef(false);

  const readStoredCart = useCallback((): StoredCartLine[] => {
    try {
      const saved = JSON.parse(localStorage.getItem(CART_STORAGE_KEY) ?? "[]") as unknown;
      if (!Array.isArray(saved)) return [];
      const merged = new Map<number, number>();
      for (const line of saved) {
        const candidate = line as Partial<StoredCartLine>;
        const productId = Number(candidate.productId);
        const quantity = Math.floor(Number(candidate.quantity));
        if (!Number.isSafeInteger(productId) || productId < 1 || !Number.isFinite(quantity) || quantity < 1) continue;
        merged.set(productId, Math.min(100, (merged.get(productId) ?? 0) + quantity));
      }
      return [...merged].map(([productId, quantity]) => ({ productId, quantity }));
    } catch {
      return [];
    }
  }, []);

  const refreshCartInternal = useCallback(async (announce = false) => {
    const saved = readStoredCart();
    if (!saved.length) {
      setCart([]);
      setCartSyncError("");
      persistCart([], announce);
      return;
    }
    setCart((current) =>
      current.length
        ? current
        : saved.map((line) => ({
            ...line,
            product: null,
            issues: ["sync_error"],
          })),
    );
    try {
      const products = await getProductsForCart(saved.map((line) => line.productId));
      setCart((current) => {
        const next = hydrateCartLines(saved, products, current);
        persistCart(next, announce);
        return next;
      });
      setCartSyncError("");
    } catch {
      // Do not overwrite stored IDs when a temporary network failure occurs.
      setCartSyncError(
        "اطلاعات از سرور دریافت نشد",
      );
    }
  }, [readStoredCart]);

  const refreshCart = useCallback(
    () => refreshCartInternal(false),
    [refreshCartInternal],
  );

  useEffect(() => {
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      let userId: string | null = null;
      try {
        userId = (await getCurrentUser())?.id ?? null;
      } catch {
        userId = null;
      }
      if (cancelled) return;
      ensureCartOwner(userId);
      setObservationUserId(userId);
      await refreshCartInternal(false);
      try {
        const savedWishlist = localStorage.getItem("redstone-wishlist");
        if (savedWishlist) setWishlist(JSON.parse(savedWishlist));
      } catch {
        // Corrupt local state is safely ignored.
      } finally {
        if (!cancelled) setHydrated(true);
      }
    }, 0);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [refreshCartInternal]);

  useEffect(() => {
    return subscribeCartChanges(() => {
      if (externalSyncRunning.current) return;
      externalSyncRunning.current = true;
      void refreshCartInternal(false).finally(() => {
        externalSyncRunning.current = false;
      });
    });
  }, [refreshCartInternal]);

  useEffect(() => {
    if (hydrated) localStorage.setItem("redstone-wishlist", JSON.stringify(wishlist));
  }, [wishlist, hydrated]);

  const observationItems = JSON.stringify(cart.map(({ productId, quantity }) => ({ productId, quantity })).sort((a,b) => a.productId-b.productId));
  useEffect(() => {
    if (!hydrated || !observationUserId) return;
    const userId = observationUserId;
    const timer = window.setTimeout(() => {
      observationQueue.current = observationQueue.current.catch(() => undefined).then(async () => {
        if (localStorage.getItem(CART_OWNER_STORAGE_KEY) !== cartOwnerToken(userId)) return;
        await apiClient("account/cart", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ userId, items: JSON.parse(observationItems) }) });
      }).catch(() => { /* Retry on focus/online; cart checkout remains independent of tracking. */ });
    }, 400);
    return () => window.clearTimeout(timer);
  }, [hydrated, observationUserId, observationItems, observationRetry]);
  useEffect(() => {
    const retry = () => setObservationRetry((value) => value + 1);
    window.addEventListener("focus", retry); window.addEventListener("online", retry);
    return () => { window.removeEventListener("focus", retry); window.removeEventListener("online", retry); };
  }, []);

  const addToCart = useCallback((product: Product, quantity = 1) => {
    if (!product.published || product.availableStock <= 0 || product.colors?.length) return;
    setCart((current) => {
      const existing = current.find((line) => line.productId === product.id);
      if (existing) {
        const desiredQuantity = Math.min(
          existing.quantity + Math.max(1, Math.floor(quantity)),
          product.availableStock,
        );
        const hydratedLine = hydrateCartLines(
          [{ productId: product.id, quantity: desiredQuantity }],
          [product],
          [existing],
        )[0];
        const next = current.map((line) =>
          line.productId === product.id ? hydratedLine : line,
        );
        persistCart(next);
        return next;
      }
      const next = [
        ...current,
        {
          productId: product.id,
          product,
          quantity: Math.max(
            1,
            Math.min(Math.floor(quantity), product.availableStock),
          ),
          issues: [],
        },
      ];
      persistCart(next);
      return next;
    });
    setHydrated(true);
    setDrawerOpen(true);
  }, []);

  const removeFromCart = useCallback((productId: number) => {
    setCart((current) => {
      const next = current.filter((line) => line.productId !== productId);
      persistCart(next);
      return next;
    });
  }, []);

  const clearCart = useCallback(() => {
    persistCart([]);
    setCart([]);
    setCartSyncError("");
  }, []);

  const changeQuantity = useCallback((productId: number, quantity: number) => {
    setCart((current) => {
      const next = current.map((line) =>
        (() => {
          if (
            line.productId !== productId ||
            !line.product ||
            !line.product.published ||
            line.product.availableStock <= 0
          ) return line;
          const desired = Math.max(1, Math.floor(quantity));
          if (desired > line.product.availableStock && desired >= line.quantity) return line;
          return hydrateCartLines(
            [{ productId, quantity: desired }],
            [line.product],
            [line],
          )[0];
        })(),
      );
      persistCart(next);
      return next;
    });
  }, []);

  const settlePaidOrder = useCallback(async (
    userId: string,
    orderId: string,
    items: PurchasedCartItem[],
  ): Promise<boolean> => {
    const result = await settlePaidOrderCart({ userId, orderId, items });
    await refreshCartInternal(false);
    return result.applied;
  }, [refreshCartInternal]);

  const toggleWishlist = useCallback((productId: number) => {
    setWishlist((current) => {
      const next = current.includes(productId)
        ? current.filter((id) => id !== productId)
        : [...current, productId];
      persistWishlist(next);
      return next;
    });
    setHydrated(true);
  }, []);

  const value = useMemo(() => {
    const cartCanCheckout =
      cart.length > 0 &&
      !cartSyncError &&
      cart.every(isCartLinePurchasable);
    return {
      cart,
      cartCount: cart.reduce((sum, line) => sum + line.quantity, 0),
      cartTotal: cart.reduce((sum, line) => {
        if (!isCartLinePurchasable(line) || !line.product) return sum;
        return sum + line.product.priceToman * line.quantity;
      }, 0),
      cartCanCheckout,
      cartSyncError,
      hydrated,
      drawerOpen,
      wishlist,
      addToCart,
      clearCart,
      removeFromCart,
      changeQuantity,
      refreshCart,
      settlePaidOrder,
      toggleWishlist,
      setDrawerOpen,
    };
  }, [
    cart,
    cartSyncError,
    hydrated,
    drawerOpen,
    wishlist,
    addToCart,
    clearCart,
    removeFromCart,
    changeQuantity,
    refreshCart,
    settlePaidOrder,
    toggleWishlist,
  ]);

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export function useStore() {
  const context = useContext(StoreContext);
  if (!context) throw new Error("useStore must be used inside StoreProvider");
  return context;
}
