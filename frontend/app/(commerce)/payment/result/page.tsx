import type { Metadata } from "next";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowLeft,
  Ban,
  Check,
  Clock3,
  PackageCheck,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
} from "lucide-react";
import { requireServerUser } from "@/lib/auth";
import {
  getOrder,
  getOrderCheckoutSnapshot,
  getOrderPaymentStatus,
  getPaymentDisplayState,
  isRetryablePayment,
  sanitizeOrderNumber,
  type PaymentDisplayState,
} from "@/lib/order-api";
import { formatPrice } from "@/lib/catalog";
import ClearPaidCart from "./ClearPaidCart";
import PaymentResultPoller from "./PaymentResultPoller";
import RetryPaymentButton from "./RetryPaymentButton";

export const metadata: Metadata = {
  title: "نتیجه پرداخت",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

type ResultPageProps = {
  searchParams: Promise<{ orderNumber?: string }>;
};

const resultCopy: Record<
  PaymentDisplayState,
  { eyebrow: string; title: string; description: string }
> = {
  paid: {
    eyebrow: "پرداخت تأیید شد",
    title: "سفارش وارد صف آماده‌سازی شد",
    description:
      "پرداخت در Backend تأیید شده است. فقط اقلام همین Order Snapshot از سبد مرورگر کم می‌شوند.",
  },
  processing: {
    eyebrow: "در انتظار نتیجه قطعی",
    title: "تأیید بانک هنوز کامل نشده است",
    description:
      "تا دریافت نتیجه قطعی، سبد خرید Settlement نمی‌شود و تلاش پرداخت جدیدی نیز ساخته نخواهد شد.",
  },
  failed: {
    eyebrow: "پرداخت ناموفق",
    title: "وجه سفارش تأیید نشد",
    description:
      "Order قبلی حفظ شده است. با اقدام صریح شما ابتدا Resume بررسی و فقط در صورت نیاز Attempt جدید ساخته می‌شود.",
  },
  canceled: {
    eyebrow: "پرداخت لغو شد",
    title: "پرداخت توسط شما لغو شد",
    description:
      "سفارش همچنان همان Order قبلی است و تا اعتبار رزرو می‌توانید پرداخت را دوباره آغاز کنید.",
  },
  expired: {
    eyebrow: "مهلت پرداخت پایان یافت",
    title: "رزرو این سفارش منقضی شده است",
    description:
      "این سفارش دیگر قابل پرداخت نیست. سبد جاری تغییر نکرده و می‌توانید Checkout تازه‌ای بسازید.",
  },
  financial_review: {
    eyebrow: "بررسی مالی",
    title: "وضعیت پرداخت در حال بررسی مالی است",
    description:
      "سفارش را دوباره پرداخت نکنید. نتیجه پس از تطبیق بانکی و ثبت تصمیم حسابرسی به‌روزرسانی می‌شود.",
  },
  reverse_pending: {
    eyebrow: "بازگشت وجه در حال انجام",
    title: "Reverse بانکی هنوز نهایی نشده است",
    description:
      "پرداخت تازه‌ای انجام ندهید. Backend عملیات Reverse را بازیابی و تا نتیجه قطعی پیگیری می‌کند.",
  },
  reversed: {
    eyebrow: "وجه برگشت داده شد",
    title: "Reverse بانکی تأیید شد",
    description:
      "این پرداخت برای سفارش قابل استفاده نیست و نتیجه Reverse به‌صورت قطعی در Backend ثبت شده است.",
  },
};

export default async function PaymentResultPage({
  searchParams,
}: ResultPageProps) {
  const rawOrderNumber = (await searchParams).orderNumber ?? "";
  const orderNumber = sanitizeOrderNumber(rawOrderNumber);
  const user = await requireServerUser(
    orderNumber
      ? `/payment/result?orderNumber=${encodeURIComponent(orderNumber)}`
      : "/payment/result",
  );

  if (!orderNumber) return <MissingOrder />;

  const [payment, order, snapshot] = await Promise.all([
    getOrderPaymentStatus(orderNumber),
    getOrder(orderNumber),
    getOrderCheckoutSnapshot(orderNumber),
  ]);
  if (!payment || payment.orderNumber !== orderNumber) return <MissingOrder />;

  const state = getPaymentDisplayState(payment);
  const copy = resultCopy[state];
  const retryable = isRetryablePayment(payment);
  const latestPayment = payment.latestPayment;
  const polling = state === "processing" || state === "reverse_pending";

  return (
    <div
      className={`payment-result site-container ${
        state === "paid"
          ? "is-success"
          : polling || state === "financial_review"
            ? "is-pending"
            : "is-failed"
      }`}
    >
      {state === "paid" && snapshot && payment.orderId ? (
        <ClearPaidCart
          userId={user.id}
          orderId={payment.orderId}
          orderNumber={payment.orderNumber}
          items={snapshot.items.map((item) => ({
            productId: item.productId,
            quantity: item.quantity,
          }))}
        />
      ) : null}
      <span className="payment-result-icon">
        {state === "paid" ? (
          <Check size={36} />
        ) : state === "processing" || state === "financial_review" ? (
          <Clock3 size={34} />
        ) : state === "canceled" ? (
          <Ban size={34} />
        ) : state === "reversed" || state === "reverse_pending" ? (
          <RotateCcw size={34} />
        ) : (
          <AlertTriangle size={34} />
        )}
      </span>
      <span className="eyebrow">{copy.eyebrow}</span>
      <h1>{copy.title}</h1>
      <p>{copy.description}</p>
      {state !== "paid" && latestPayment?.errorMessage ? (
        <p className="form-error" role="alert">
          {latestPayment.errorMessage}
        </p>
      ) : null}

      <dl className="payment-result-details">
        <div>
          <dt>شماره سفارش</dt>
          <dd dir="ltr">{payment.orderNumber}</dd>
        </div>
        <div>
          <dt>مبلغ</dt>
          <dd>{snapshot ? formatPrice(snapshot.totalToman) : order ? formatPrice(order.totalToman) : "—"}</dd>
        </div>
        <div>
          <dt>آخرین تلاش</dt>
          <dd>{latestPayment ? latestPayment.attemptNumber.toLocaleString("fa-IR") : "ثبت نشده"}</dd>
        </div>
        <div>
          <dt>وضعیت بانکی</dt>
          <dd dir="ltr">{latestPayment?.status ?? payment.paymentStatus}</dd>
        </div>
        <div>
          <dt>شماره مرجع</dt>
          <dd dir="ltr">{latestPayment?.referenceNumber ?? "—"}</dd>
        </div>
      </dl>

      {polling ? <PaymentResultPoller orderNumber={payment.orderNumber} /> : null}

      <div className="success-actions">
        {retryable ? (
          <RetryPaymentButton
            orderId={payment.orderId ?? order?.orderId}
            orderNumber={payment.orderNumber}
          />
        ) : null}
        {polling ? (
          <Link
            className="button button-primary button-large"
            href={`/payment/result?orderNumber=${encodeURIComponent(payment.orderNumber)}`}
          >
            <RefreshCw size={18} />
            بررسی دستی
          </Link>
        ) : null}
        <Link
          className={retryable || polling ? "button button-outline button-large" : "button button-primary button-large"}
          href="/account/orders"
        >
          <PackageCheck size={18} />
          سفارش‌های من
        </Link>
        {state === "expired" || state === "reversed" ? (
          <Link className="button button-outline button-large" href="/shop">
            شروع خرید جدید
            <ArrowLeft size={18} />
          </Link>
        ) : null}
      </div>
      <div className="secure-note payment-result-note">
        <ShieldCheck size={17} />
        نتیجه فقط از Payment Intent و Order ثبت‌شده در Backend خوانده می‌شود؛ Query String بانک معیار موفقیت نیست.
      </div>
    </div>
  );
}

function MissingOrder() {
  return (
    <div className="payment-result site-container is-failed">
      <span className="payment-result-icon"><AlertTriangle size={34} /></span>
      <span className="eyebrow">نتیجه پرداخت</span>
      <h1>سفارش در دسترس نیست</h1>
      <p>شماره سفارش معتبر نیست، سفارش متعلق به این حساب نیست یا دیگر در دسترس قرار ندارد.</p>
      <Link className="button button-primary" href="/account/orders">
        سفارش‌های من
        <ArrowLeft size={18} />
      </Link>
    </div>
  );
}
