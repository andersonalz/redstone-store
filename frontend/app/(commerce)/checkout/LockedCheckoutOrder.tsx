"use client";

import {
  AlertTriangle,
  ArrowLeft,
  Clock3,
  CreditCard,
  MapPin,
  PackageCheck,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Truck,
  UserRound,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { ApiError } from "@/lib/api-client";
import {
  cancelForRecheckout,
  type CheckoutResponse,
} from "@/lib/checkout-api";
import {
  clearCheckoutSession,
  type CheckoutSession,
} from "@/lib/checkout-session";
import {
  canExplicitlyRetryPayment,
  canStartPayment,
  getClientOrderPaymentStatus,
  isPaymentCancellationBlocked,
  isPaymentObservationState,
  isPaymentTerminalForResult,
  type ClientPaymentStatus,
} from "@/lib/order-client-api";
import {
  resumeOrderPayment,
  startOrderPayment,
  retryOrderPayment,
  submitPaymentRedirect,
} from "@/lib/payment-api";
import { formatPrice } from "@/lib/catalog";

function reservationText(expiresAt: string, now: number | null): string {
  if (now === null) return "در حال محاسبه…";
  const remaining = Math.max(0, Date.parse(expiresAt) - now);
  if (remaining <= 0) return "مهلت رزرو پایان یافته است";
  const totalSeconds = Math.ceil(remaining / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes.toLocaleString("fa-IR")} دقیقه و ${seconds.toLocaleString("fa-IR")} ثانیه`;
}

function paymentError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 0) return "اطلاعات از سرور دریافت نشد";
    if (error.status === 401) return "برای ادامه پرداخت دوباره وارد حساب شوید.";
    if (error.status === 409) {
      const body = error.body && typeof error.body === "object" ? error.body as { code?: unknown } : null;
      const code = typeof body?.code === "string" ? body.code : "";
      if (["ORDER_EXPIRED", "RESERVATION_EXPIRED"].includes(code)) {
        return "مهلت رزرو سفارش پایان یافته است. خرید جدیدی آغاز کنید.";
      }
      if (code === "PAYMENT_IN_PROGRESS") {
        return "پرداخت قبلی هنوز در حال بررسی است. تلاش تازه ایجاد نشد.";
      }
    }
  }
  return "ادامه پرداخت ممکن نشد. وضعیت سفارش را از صفحه نتیجه بررسی کنید.";
}

export default function LockedCheckoutOrder({
  snapshot,
  session,
}: {
  snapshot: CheckoutResponse;
  session: CheckoutSession;
}) {
  const [now, setNow] = useState<number | null>(null);
  const [pending, setPending] = useState<"resume" | "retry" | "cancel" | "">("");
  const [error, setError] = useState("");
  const [retryAvailable, setRetryAvailable] = useState(false);
  const [paymentStatus, setPaymentStatus] = useState<ClientPaymentStatus | null>(null);
  const [statusLoading, setStatusLoading] = useState(true);

  useEffect(() => {
    const updateNow = () => setNow(Date.now());
    updateNow();
    const timer = window.setInterval(updateNow, 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void getClientOrderPaymentStatus(snapshot.orderNumber, controller.signal)
      .then((status) => {
        setPaymentStatus(status);
        setRetryAvailable(canExplicitlyRetryPayment(status));
      })
      .catch((caught) => {
        if (controller.signal.aborted) return;
        if (caught instanceof ApiError && caught.status === 401) {
          window.location.assign(`/login?returnTo=${encodeURIComponent("/checkout")}`);
          return;
        }
        setError("وضعیت مالی سفارش دریافت نشد. عملیات تغییردهنده تا بررسی دوباره مسدود است.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setStatusLoading(false);
      });
    return () => controller.abort();
  }, [snapshot.orderNumber]);

  const expired = now !== null && Date.parse(snapshot.reservationExpiresAt) <= now;
  const cancelAllowed =
    !expired &&
    !statusLoading &&
    paymentStatus !== null &&
    !isPaymentCancellationBlocked(paymentStatus);
  const resultUrl = `/payment/result?orderNumber=${encodeURIComponent(snapshot.orderNumber)}`;
  const recipientName = `${snapshot.recipient.firstName} ${snapshot.recipient.lastName}`.trim();
  const address = useMemo(
    () => [snapshot.address.province, snapshot.address.city, snapshot.address.address, snapshot.address.unit]
      .filter(Boolean)
      .join("، "),
    [snapshot.address],
  );

  const continuePayment = async () => {
    if (pending || !session.orderId) return;
    setPending("resume");
    setError("");
    setRetryAvailable(false);
    try {
      const payment = await getClientOrderPaymentStatus(snapshot.orderNumber);
      setPaymentStatus(payment);
      if (isPaymentTerminalForResult(payment) || isPaymentObservationState(payment)) {
        window.location.assign(resultUrl);
        return;
      }
      try {
        const resumed = await resumeOrderPayment(session.orderId);
        submitPaymentRedirect(resumed.redirect);
        return;
      } catch (resumeError) {
        if (resumeError instanceof ApiError && resumeError.status === 401) throw resumeError;
        const body = resumeError instanceof ApiError && resumeError.body && typeof resumeError.body === "object"
          ? resumeError.body as { code?: unknown }
          : null;
        const resumeCode = typeof body?.code === "string" ? body.code : "";
        const resumeUnavailable = resumeError instanceof ApiError && resumeError.status === 409 && [
          "PAYMENT_RETRY_REQUIRED",
          "PAYMENT_ATTEMPT_IN_PROGRESS",
        ].includes(resumeCode);
        if (!resumeUnavailable) throw resumeError;
        if (canStartPayment(payment) && resumeCode === "PAYMENT_RETRY_REQUIRED") {
          const started = await startOrderPayment(session.orderId);
          submitPaymentRedirect(started.redirect);
          return;
        }
        setRetryAvailable(canExplicitlyRetryPayment(payment));
        if (resumeCode === "PAYMENT_ATTEMPT_IN_PROGRESS") {
          window.location.assign(resultUrl);
          return;
        }
        setError(
          canExplicitlyRetryPayment(payment)
            ? "Redirect قبلی معتبر نیست. برای ایجاد تلاش بانکی جدید، دکمه «تلاش جدید پرداخت» را بزنید."
            : paymentError(resumeError),
        );
      }
    } catch (caught) {
      if (caught instanceof ApiError && caught.status === 401) {
        window.location.assign(`/login?returnTo=${encodeURIComponent("/checkout")}`);
        return;
      }
      setError(paymentError(caught));
    } finally {
      setPending("");
    }
  };

  const retryPayment = async () => {
    if (pending || !session.orderId) return;
    setPending("retry");
    setError("");
    try {
      const payment = await getClientOrderPaymentStatus(snapshot.orderNumber);
      setPaymentStatus(payment);
      if (!canExplicitlyRetryPayment(payment)) {
        window.location.assign(resultUrl);
        return;
      }
      try {
        const resumed = await resumeOrderPayment(session.orderId);
        submitPaymentRedirect(resumed.redirect);
        return;
      } catch (resumeError) {
        if (resumeError instanceof ApiError && resumeError.status === 401) throw resumeError;
        const body = resumeError instanceof ApiError && resumeError.body && typeof resumeError.body === "object"
          ? resumeError.body as { code?: unknown }
          : null;
        const code = typeof body?.code === "string" ? body.code : "";
        if (!(resumeError instanceof ApiError && resumeError.status === 409 && code === "PAYMENT_RETRY_REQUIRED")) {
          throw resumeError;
        }
      }
      const retried = await retryOrderPayment(session.orderId);
      submitPaymentRedirect(retried.redirect);
    } catch (caught) {
      if (caught instanceof ApiError && caught.status === 401) {
        window.location.assign(`/login?returnTo=${encodeURIComponent("/checkout")}`);
        return;
      }
      setError(paymentError(caught));
      setPending("");
    }
  };

  const cancel = async () => {
    if (pending || !session.orderId) return;
    setPending("cancel");
    setError("");
    try {
      await cancelForRecheckout(session.orderId);
      clearCheckoutSession(window.sessionStorage);
      window.location.assign("/cart?recheckout=1");
    } catch (caught) {
      setError(
        caught instanceof ApiError && caught.status === 409
          ? "به‌دلیل وجود شواهد بانکی یا پردازش مالی، لغو این سفارش ممکن نیست. ابتدا وضعیت پرداخت را بررسی کنید."
          : "لغو سفارش انجام نشد. هیچ موجودی یا پرداختی در Frontend تغییر نکرد.",
      );
      setPending("");
    }
  };

  return (
    <div className="checkout-page checkout-locked-page">
      <div className="checkout-heading site-container">
        <span className="eyebrow">سفارش قطعی</span>
        <h1>اطلاعات سفارش قفل شده است</h1>
        <p>
          این صفحه فقط Snapshot ثبت‌شده در Backend را نمایش می‌دهد. تغییر سبد در Tab دیگر روی این سفارش اثری ندارد.
        </p>
      </div>

      <div className="site-container checkout-grid">
        <div className="checkout-sections">
          <section className="checkout-card locked-snapshot-card">
            <header><span><UserRound size={20} /></span><div><h2>گیرنده</h2><p>ثبت‌شده در Order Snapshot</p></div></header>
            <dl className="locked-snapshot-grid">
              <div><dt>نام</dt><dd>{recipientName}</dd></div>
              <div><dt>موبایل</dt><dd dir="ltr">{snapshot.recipient.phone}</dd></div>
              <div><dt>ایمیل</dt><dd dir="ltr">{snapshot.recipient.email ?? "—"}</dd></div>
            </dl>
          </section>

          <section className="checkout-card locked-snapshot-card">
            <header><span><MapPin size={20} /></span><div><h2>آدرس تحویل</h2><p>قابل ویرایش مستقیم نیست</p></div></header>
            <p>{address}</p>
            <p>کد پستی: <span dir="ltr">{snapshot.address.postalCode}</span></p>
          </section>

          <section className="checkout-card locked-snapshot-card">
            <header><span><Truck size={20} /></span><div><h2>ارسال و رزرو</h2><p>براساس قرارداد سفارش</p></div></header>
            <dl className="locked-snapshot-grid">
              <div><dt>روش ارسال</dt><dd>{snapshot.shippingMethod}</dd></div>
              <div><dt>مهلت رزرو</dt><dd className={expired ? "form-error" : ""}>{reservationText(snapshot.reservationExpiresAt, now)}</dd></div>
            </dl>
          </section>
        </div>

        <aside className="checkout-summary">
          <h2>Snapshot سفارش</h2>
          <p className="secure-note"><ShieldCheck size={17} />شماره سفارش: <span dir="ltr">{snapshot.orderNumber}</span></p>
          <div className="checkout-products">
            {snapshot.items.map((item) => (
              <article key={`${item.productId}-${item.sku}`}>
                <span className="snapshot-product-icon"><PackageCheck size={25} /></span>
                <div><strong>{item.title}</strong><span>تعداد {item.quantity.toLocaleString("fa-IR")} · {item.sku}</span></div>
                <b>{formatPrice(item.lineTotalToman)}</b>
              </article>
            ))}
          </div>
          <dl>
            <div><dt>جمع کالاها</dt><dd>{formatPrice(snapshot.subtotalToman)}</dd></div>
            <div><dt>ارسال</dt><dd>{snapshot.shippingToman ? formatPrice(snapshot.shippingToman) : "رایگان"}</dd></div>
            {snapshot.discountToman > 0 ? <div className="discount-row"><dt>تخفیف {snapshot.coupon?.code ?? "سفارش"}</dt><dd>− {formatPrice(snapshot.discountToman)}</dd></div> : null}
            <div className="order-total"><dt>مبلغ قطعی</dt><dd>{formatPrice(snapshot.totalToman)}</dd></div>
          </dl>

          {expired ? <p className="form-error checkout-submit-error"><AlertTriangle size={16} />مهلت رزرو این سفارش پایان یافته است.</p> : null}
          {error ? <p className="form-error checkout-submit-error" role="alert">{error}</p> : null}

          {!expired ? (
            <button className="button button-primary button-large button-block" type="button" disabled={Boolean(pending)} onClick={continuePayment}>
              {pending === "resume" ? "در حال بررسی Redirect قبلی…" : "ادامه پرداخت امن"}
              <CreditCard size={19} />
            </button>
          ) : null}
          {retryAvailable ? (
            <button className="button button-outline button-large button-block" type="button" disabled={Boolean(pending)} onClick={retryPayment}>
              {pending === "retry" ? "در حال ایجاد تلاش جدید…" : "تلاش جدید پرداخت"}
              <RefreshCw size={18} />
            </button>
          ) : null}
          <Link className="button button-outline button-large button-block" href={resultUrl}>
            مشاهده وضعیت پرداخت
            <Clock3 size={18} />
          </Link>
          {cancelAllowed ? (
            <button className="button button-ghost button-block" type="button" disabled={Boolean(pending)} onClick={cancel}>
              {pending === "cancel" ? "در حال لغو…" : "لغو سفارش و بازگشت به سبد"}
              <RotateCcw size={18} />
            </button>
          ) : expired ? (
            <Link className="button button-outline button-block" href="/cart">
              بازگشت به سبد
              <ArrowLeft size={18} />
            </Link>
          ) : (
            <p className="secure-note">لغو و ویرایش تا تعیین وضعیت بانکی این سفارش مسدود است.</p>
          )}
        </aside>
      </div>
    </div>
  );
}
