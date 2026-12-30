import Link from "next/link";
import { ArrowLeft, Clock3, PackageCheck } from "lucide-react";
import { requireServerUser } from "@/lib/auth";
import {
  getOrders,
  getPaymentDisplayState,
  type OrderSummary,
} from "@/lib/order-api";
import { formatPrice } from "@/lib/catalog";

export const dynamic = "force-dynamic";

const statusLabels: Record<string, string> = {
  pending_payment: "در انتظار پرداخت",
  paid: "پرداخت‌شده",
  processing: "در حال آماده‌سازی",
  shipped: "ارسال‌شده",
  delivered: "تحویل‌شده",
  canceled: "لغوشده",
  expired: "مهلت پرداخت پایان یافته",
  payment_resolution_required: "نیازمند تعیین وضعیت مالی",
  refund_pending: "در انتظار بازپرداخت",
  refunded: "بازپرداخت‌شده",
};

function paymentLabel(order: OrderSummary): {
  label: string;
  state: string;
} {
  const paymentState = getPaymentDisplayState({
    orderStatus: order.status,
    paymentStatus: order.paymentStatus,
    latestPayment: order.latestPayment,
  });
  const labels: Record<typeof paymentState, string> = {
    paid: "پرداخت تأییدشده",
    processing: "در حال تعیین نتیجه پرداخت",
    failed: "پرداخت ناموفق",
    canceled: "پرداخت لغوشده",
    expired: "مهلت پرداخت پایان یافته",
    financial_review: "در حال بررسی مالی",
    reverse_pending: "بازگشت وجه در حال انجام",
    reversed: "وجه برگشت داده شد",
  };
  return {
    label: paymentState === "paid"
      ? statusLabels[order.status] ?? labels[paymentState]
      : labels[paymentState],
    state: paymentState,
  };
}

export default async function OrdersPage() {
  await requireServerUser("/account/orders");
  const orders = await getOrders();

  return (
    <div className="wishlist-page">
      <span className="eyebrow">حساب کاربری</span>
      <h1>سفارش‌های من</h1>
      {orders.length ? (
        <div className="customer-orders">
          {orders.map((order) => {
            const display = paymentLabel(order);
            return (
              <article key={order.orderNumber}>
                <span className={`order-state state-${display.state}`}>
                  <Clock3 size={15} />
                  {display.label}
                </span>
                <div>
                  <strong dir="ltr">{order.orderNumber}</strong>
                  <small>
                    {order.createdAt
                      ? new Intl.DateTimeFormat("fa-IR", {
                          dateStyle: "medium",
                        }).format(new Date(order.createdAt))
                      : "—"}
                  </small>
                </div>
                <div>
                  <span>{formatPrice(order.totalToman)}</span>
                  <small>
                    {order.latestPayment
                      ? `SEP · تلاش ${order.latestPayment.attemptNumber.toLocaleString("fa-IR")}`
                      : "هنوز تلاشی ثبت نشده"}
                  </small>
                </div>
                <Link
                  className="text-link"
                  href={`/account/orders/${encodeURIComponent(order.orderNumber)}`}
                >
                  جزئیات و فاکتور
                  <ArrowLeft size={16} />
                </Link>
              </article>
            );
          })}
        </div>
      ) : (
        <div className="wishlist-empty">
          <span>
            <PackageCheck size={31} />
          </span>
          <h2>هنوز سفارشی ثبت نکرده‌ای</h2>
          <p>پس از اولین خرید، وضعیت آماده‌سازی و ارسال را اینجا دنبال می‌کنی.</p>
          <Link className="button button-primary" href="/shop">
            انتخاب اولین مدل
            <ArrowLeft size={18} />
          </Link>
        </div>
      )}
    </div>
  );
}
