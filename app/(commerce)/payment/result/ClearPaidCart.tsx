"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { useStore } from "@/app/(commerce)/store-context";
import { clearRememberedCheckoutOrder } from "@/lib/checkout-session";

export default function ClearPaidCart({
  userId,
  orderId,
  orderNumber,
  items,
}: {
  userId: string;
  orderId: string;
  orderNumber: string;
  items: Array<{ productId: number; quantity: number }>;
}) {
  const router = useRouter();
  const { settlePaidOrder } = useStore();
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    void settlePaidOrder(userId, orderId, items)
      .then(() => {
        if (!active) return;
        clearRememberedCheckoutOrder(orderNumber);
        router.replace(`/account/orders/${encodeURIComponent(orderNumber)}`);
      })
      .catch(() => {
        if (active) {
          setError(
            "سبد این مرورگر هنوز Settlement نشده است؛ سفارش پرداخت‌شده باقی می‌ماند و می‌توانید صفحه را دوباره باز کنید.",
          );
        }
      });
    return () => {
      active = false;
    };
  }, [items, orderId, orderNumber, settlePaidOrder, userId, router]);

  return error ? <p className="form-error" role="alert">{error}</p> : null;
}
