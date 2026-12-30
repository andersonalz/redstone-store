"use client";

import { useState } from "react";
import { RefreshCw } from "lucide-react";
import { ApiError } from "@/lib/api-client";
import { getRememberedCheckoutOrderId } from "@/lib/checkout-session";
import {
  canExplicitlyRetryPayment,
  getClientOrderPaymentStatus,
} from "@/lib/order-client-api";
import {
  resumeOrderPayment,
  retryOrderPayment,
  submitPaymentRedirect,
} from "@/lib/payment-api";

type RetryPaymentButtonProps = {
  orderNumber: string;
  orderId?: string | null;
  className?: string;
};

function retryErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 0) return "اطلاعات از سرور دریافت نشد";
    if (error.status === 401) return "برای پرداخت دوباره وارد حساب شوید.";
    if (error.status === 404) return "این سفارش برای حساب شما پیدا نشد.";
    if (error.status === 409) {
      const body =
        typeof error.body === "object" && error.body !== null
          ? (error.body as { code?: unknown })
          : null;
      if (body?.code === "RESERVATION_EXPIRED" || body?.code === "ORDER_EXPIRED") {
        return "مهلت رزرو این سفارش پایان یافته و پرداخت دوباره ممکن نیست.";
      }
      if (body?.code === "ORDER_ALREADY_PAID") {
        return "این سفارش قبلاً پرداخت شده است.";
      }
      return "این سفارش اکنون قابل پرداخت دوباره نیست.";
    }
    if (error.status >= 500) {
      return "درگاه در دسترس نیست؛ سفارش جدیدی ساخته نشد. دوباره تلاش کنید.";
    }
  }
  return "آغاز پرداخت دوباره ممکن نشد. کمی بعد تلاش کنید.";
}

export default function RetryPaymentButton({
  orderNumber,
  orderId,
  className = "button button-primary button-large",
}: RetryPaymentButtonProps) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  const retry = async () => {
    if (pending) return;
    const resolvedOrderId =
      orderId ?? getRememberedCheckoutOrderId(orderNumber);
    if (!resolvedOrderId) {
      setError(
        "شناسه امن این سفارش در پاسخ Backend موجود نیست؛ از جزئیات سفارش دوباره تلاش کنید.",
      );
      return;
    }

    setPending(true);
    setError("");
    try {
      const status = await getClientOrderPaymentStatus(orderNumber);
      if (!canExplicitlyRetryPayment(status)) {
        window.location.reload();
        return;
      }
      try {
        const resumed = await resumeOrderPayment(resolvedOrderId);
        submitPaymentRedirect(resumed.redirect);
        return;
      } catch (resumeError) {
        if (resumeError instanceof ApiError && resumeError.status === 401) {
          throw resumeError;
        }
        const body = resumeError instanceof ApiError && resumeError.body && typeof resumeError.body === "object"
          ? resumeError.body as { code?: unknown }
          : null;
        const code = typeof body?.code === "string" ? body.code : "";
        if (!(resumeError instanceof ApiError && resumeError.status === 409 && code === "PAYMENT_RETRY_REQUIRED")) {
          throw resumeError;
        }
      }
      const payment = await retryOrderPayment(resolvedOrderId);
      submitPaymentRedirect(payment.redirect);
    } catch (caught) {
      if (caught instanceof ApiError && caught.status === 401) {
        window.location.assign(
          `/login?returnTo=${encodeURIComponent(
            `/payment/result?orderNumber=${orderNumber}`,
          )}`,
        );
        return;
      }
      setError(retryErrorMessage(caught));
      setPending(false);
    }
  };

  return (
    <div className="payment-retry">
      <button
        className={className}
        disabled={pending}
        onClick={retry}
        type="button"
      >
        <RefreshCw className={pending ? "is-spinning" : undefined} size={18} />
        {pending ? "در حال اتصال به درگاه…" : "پرداخت دوباره"}
      </button>
      {error ? <p role="alert">{error}</p> : null}
    </div>
  );
}
