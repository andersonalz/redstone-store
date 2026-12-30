import { requireServerUser } from "@/lib/auth";
import {
  getOrder,
  getPaymentDisplayState,
  isRetryablePayment,
  sanitizeOrderNumber,
} from "@/lib/order-api";
import { formatPrice } from "@/lib/catalog";
import { notFound } from "next/navigation";
import Link from "next/link";
import { ArrowRight, Printer, Truck } from "lucide-react";
import RetryPaymentButton from "@/app/(commerce)/payment/result/RetryPaymentButton";
import ReturnRequestForm from "./ReturnRequestForm";

export const dynamic = "force-dynamic";
type Props = { params: Promise<{ orderNumber: string }> };

const returnStatusLabels: Record<string, string> = {
  submitted: "ثبت‌شده و در انتظار بررسی",
  approved: "تأییدشده",
  rejected: "ردشده",
  received: "کالا دریافت شد",
  refund_pending: "در انتظار بازپرداخت",
  refunded: "بازپرداخت‌شده",
  refund_failed: "بازپرداخت ناموفق",
  canceled: "لغوشده",
};

const paymentStateLabels = {
  paid: "تأییدشده",
  processing: "در انتظار نتیجه قطعی",
  failed: "ناموفق",
  canceled: "لغوشده",
  expired: "منقضی‌شده",
  financial_review: "در حال بررسی مالی — پرداخت مجدد نکنید",
  reverse_pending: "بازگشت وجه در حال انجام",
  reversed: "وجه برگشت داده شد",
} as const;

export default async function OrderDetailPage({ params }: Props) {
  const raw = sanitizeOrderNumber((await params).orderNumber);
  if (!raw) notFound();
  await requireServerUser(
    `/account/orders/${encodeURIComponent(raw)}`,
  );
  const order = await getOrder(raw);
  if (!order) notFound();
  const items = order.items ?? [];
  const paymentState = getPaymentDisplayState({
    orderStatus: order.status,
    paymentStatus: order.paymentStatus,
    latestPayment: order.latestPayment,
  });
  const retryable = isRetryablePayment({
    orderStatus: order.status,
    paymentStatus: order.paymentStatus,
    latestPayment: order.latestPayment,
  });
  const canCancel =
    !order.returnRequest &&
    ["pending_payment", "paid", "processing"].includes(order.status);
  const canReturn =
    !order.returnRequest &&
    ["shipped", "delivered"].includes(order.status);
  const hasRecipient =
    order.recipientName ||
    order.phone ||
    order.province ||
    order.city ||
    order.address ||
    order.postalCode;

  return (
    <main className="invoice-page">
      <header className="invoice-toolbar">
        <Link href="/account/orders">
          <ArrowRight size={17} />
          بازگشت به سفارش‌ها
        </Link>
        <span className="print-hint">
          <Printer size={17} />
          برای چاپ از منوی مرورگر استفاده کنید
        </span>
      </header>
      <section className="invoice-sheet">
        <header>
          <div>
            <span className="eyebrow">فاکتور رداستون</span>
            <h1 dir="ltr">{order.orderNumber}</h1>
          </div>
          <div>
            <span>تاریخ سفارش</span>
            <strong>
              {order.createdAt
                ? new Intl.DateTimeFormat("fa-IR").format(
                    new Date(order.createdAt),
                  )
                : "—"}
            </strong>
          </div>
        </header>
        {hasRecipient ? (
          <div className="invoice-customer">
            {order.recipientName || order.phone ? (
              <p>
                <b>گیرنده:</b> {order.recipientName ?? "—"}
                {order.phone ? <> · <span dir="ltr">{order.phone}</span></> : null}
              </p>
            ) : null}
            {order.province || order.city || order.address ? (
              <p>
                <b>نشانی:</b>{" "}
                {[order.province, order.city, order.address, order.unit]
                  .filter(Boolean)
                  .join("، ")}
              </p>
            ) : null}
            {order.postalCode ? (
              <p><b>کد پستی:</b> <span dir="ltr">{order.postalCode}</span></p>
            ) : null}
          </div>
        ) : null}
        <div className="invoice-payment-state">
          <span>وضعیت پرداخت</span>
          <strong>
            {paymentStateLabels[paymentState]}
          </strong>
          {order.latestPayment ? (
            <small>
              آخرین تلاش: {order.latestPayment.attemptNumber.toLocaleString("fa-IR")}
              {order.latestPayment.referenceNumber
                ? ` · مرجع ${order.latestPayment.referenceNumber}`
                : ""}
            </small>
          ) : null}
          {paymentState !== "paid" && order.latestPayment?.errorMessage ? (
            <small className="form-error">
              {order.latestPayment.errorMessage}
            </small>
          ) : null}
        </div>
        <table>
          <thead><tr><th>محصول</th><th>تعداد</th><th>قیمت واحد</th><th>جمع</th></tr></thead>
          <tbody>
            {items.map((item) => (
              <tr key={item.sku}>
                <td>{item.title}<small dir="ltr">{item.sku}</small></td>
                <td>{item.quantity.toLocaleString("fa-IR")}</td>
                <td>{formatPrice(item.unitPriceToman)}</td>
                <td>{formatPrice(item.lineTotalToman)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <dl className="invoice-totals">
          <div><dt>جمع کالاها</dt><dd>{formatPrice(order.subtotalToman)}</dd></div>
          <div><dt>ارسال</dt><dd>{formatPrice(order.shippingToman)}</dd></div>
          {order.discountToman > 0 && <div><dt>تخفیف</dt><dd>− {formatPrice(order.discountToman)}</dd></div>}
          <div><dt>مبلغ نهایی</dt><dd>{formatPrice(order.totalToman)}</dd></div>
        </dl>
        {order.trackingCode && (
          <div className="shipment-card">
            <Truck size={22} />
            <span><b>{order.carrier ?? "ارسال سفارش"}</b><small>کد رهگیری</small></span>
            <strong dir="ltr">{order.trackingCode}</strong>
          </div>
        )}
      </section>
      {retryable ? (
        <RetryPaymentButton
          orderId={order.orderId}
          orderNumber={order.orderNumber}
        />
      ) : null}
      {order.returnRequest ? (
        <section className="return-request-status">
          <h2>
            {order.returnRequest.kind === "cancel"
              ? "وضعیت درخواست لغو"
              : "وضعیت مرجوعی"}
          </h2>
          <p>{returnStatusLabels[order.returnRequest.status]}</p>
          <small>{order.returnRequest.reason}</small>
          {order.returnRequest.refundAmountRial > 0 ? (
            <small>
              مبلغ بازپرداخت:{" "}
              {new Intl.NumberFormat("fa-IR").format(
                order.returnRequest.refundAmountRial,
              )}{" "}
              ریال
            </small>
          ) : null}
          {order.returnRequest.refundReference ? (
            <small dir="ltr">
              Refund Reference: {order.returnRequest.refundReference}
            </small>
          ) : null}
        </section>
      ) : null}
      {canCancel ? (
        <ReturnRequestForm orderNumber={order.orderNumber} kind="cancel" />
      ) : canReturn ? (
        <ReturnRequestForm orderNumber={order.orderNumber} kind="return" />
      ) : null}
    </main>
  );
}
