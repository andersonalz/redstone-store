"use client";

import {
  Boxes,
  Check,
  ChevronDown,
  Save,
  CircleDollarSign,
  CreditCard,
  PackageCheck,
  RefreshCw,
  RotateCcw,
  ShoppingBag,
  TriangleAlert,
  Truck,
} from "lucide-react";
import { useRouter } from "next/navigation";
import FinanceWorkspace from "./FinanceWorkspace";
import ManagementWorkspace from "./ManagementWorkspace";
import AdminSidebar from "./AdminSidebar";
import { useEffect, useMemo, useState } from "react";

import {
  getAdminOverview,
  getAdminReturns,
  updateAdminReturn,
  type AdminOverviewDto,
  type AdminReturn,
  type AdminReturnStatus,
} from "@/lib/admin-api";

const statusLabels: Record<string, string> = {
  pending_payment: "در انتظار پرداخت",
  paid: "پرداخت‌شده",
  processing: "در حال آماده‌سازی",
  shipped: "ارسال‌شده",
  delivered: "تحویل‌شده",
  canceled: "لغوشده",
  expired: "منقضی‌شده",
  refund_pending: "در انتظار بازپرداخت",
  refunded: "بازپرداخت‌شده",
  payment_resolution_required: "نیازمند تعیین تکلیف مالی",
  created: "ایجادشده",
  token_requesting: "درخواست توکن",
  token_ready: "توکن آماده",
  redirected: "ارسال به درگاه",
  callback_received: "بازگشت از درگاه",
  verify_pending: "در صف تأیید",
  verifying: "در حال تأیید",
  verify_retry_pending: "تلاش مجدد تأیید",
  succeeded: "موفق",
  failed_confirmed: "ناموفق قطعی",
  canceled_confirmed: "لغوشده قطعی",
  reverse_pending: "در انتظار Reverse",
  reverse_retry_pending: "تلاش مجدد Reverse",
  reversed: "Reverse شده",
  manual_review: "بررسی مالی",
  submitted: "ثبت‌شده",
  approved: "تأییدشده",
  rejected: "ردشده",
  received: "دریافت‌شده",
  refund_failed: "بازپرداخت ناموفق",
};

function formatNumber(value: number | null | undefined) {
  const safe = typeof value === "number" && Number.isFinite(value) ? value : 0;
  return safe.toLocaleString("fa-IR");
}

function formatInteger(value: string | null | undefined, unit?: string) {
  try {
    const formatted = new Intl.NumberFormat("fa-IR").format(BigInt(value ?? "0"));
    return unit ? `${formatted} ${unit}` : formatted;
  } catch {
    return unit ? `۰ ${unit}` : "۰";
  }
}

function formatDate(value: string | null | undefined) {
  if (!value || !Number.isFinite(Date.parse(value))) return "—";
  return new Intl.DateTimeFormat("fa-IR", {
    dateStyle: "short",
    timeStyle: "short",
  }).format(new Date(value));
}

function paymentStatusLabel(status: string) {
  return statusLabels[status] ?? status;
}

type AdminTab = "overview" | "orders" | "returns" | "products" | "payments" | "financial";
export default function AdminDashboard({ initialTab = "overview" }: { adminName: string; initialTab?: AdminTab }) {
  const router = useRouter();
  const activeTab = initialTab;
  const setActiveTab = (tab: AdminTab) => router.push(tab === "overview" ? "/admin" : `/admin?tab=${tab}`);
  const [data, setData] = useState<AdminOverviewDto | null>(null);
  const [returns, setReturns] = useState<AdminReturn[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState("");

  const load = async () => {
    setLoading(true);
    setError("");
    try {
      const [overview, returnRequests] = await Promise.all([
        getAdminOverview(),
        getAdminReturns(),
      ]);
      setData(overview);
      setReturns(returnRequests);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "دریافت اطلاعات ناموفق بود.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (["orders", "products", "payments", "financial"].includes(activeTab)) return;
    let active = true;
    const initialLoad = async () => {
      try {
        const [overview, returnRequests] = await Promise.all([
          getAdminOverview(),
          getAdminReturns(),
        ]);
        if (active) {
          setData(overview);
          setReturns(returnRequests);
        }
      } catch (cause) {
        if (active) {
          setError(
            cause instanceof Error ? cause.message : "دریافت اطلاعات ناموفق بود.",
          );
        }
      } finally {
        if (active) setLoading(false);
      }
    };
    void initialLoad();
    return () => {
      active = false;
    };
  }, [activeTab]);

  const lowStock = useMemo(
    () =>
      data?.products.filter(
        (product) => product.availableStock <= 5,
      ) ?? [],
    [data],
  );

  const save = async (key: string, action: () => Promise<unknown>) => {
    setSaving(key);
    setError("");
    try {
      await action();
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "ذخیره انجام نشد.");
    } finally {
      setSaving("");
    }
  };

  if (activeTab === "payments" || activeTab === "financial") return <div className="admin-layout site-container"><AdminSidebar active={activeTab} /><FinanceWorkspace key={activeTab} kind={activeTab} /></div>;

  if (activeTab === "orders" || activeTab === "products") return <div className="admin-layout site-container"><AdminSidebar active={activeTab} /><ManagementWorkspace key={activeTab} kind={activeTab} /></div>;

  return (
    <div className="admin-layout site-container">
      <AdminSidebar active={activeTab} />

      <div className="admin-main">
        <header className="admin-topbar">
          <div><span className="eyebrow">پنل عملیاتی رداستون</span><h1>{activeTab === "overview" ? "نمای کلی" : "مرجوعی‌ها"}</h1></div>
          <button className="admin-refresh" onClick={() => void load()} disabled={loading}><RefreshCw size={17} className={loading ? "is-spinning" : ""} />تازه‌سازی</button>
        </header>
        {error ? <div className="admin-alert" role="alert"><TriangleAlert size={18} />{error}</div> : null}
        {loading ? <div className="admin-loading">در حال آماده‌سازی پنل…</div> : null}
        {loading || error || !data ? null : activeTab === "overview" ? (
          <>
            <div className="admin-metrics">
              <article><ShoppingBag size={22} /><span>کل سفارش‌ها</span><strong>{formatNumber(data.metrics.totalOrders)}</strong></article>
              <article><CircleDollarSign size={22} /><span>فروش تأییدشده</span><strong>{formatInteger(data.metrics.paidRevenueToman, "تومان")}</strong></article>
              <article><CreditCard size={22} /><span>در انتظار پرداخت</span><strong>{formatNumber(data.metrics.pendingPaymentOrders)}</strong></article>
              <article><PackageCheck size={22} /><span>در حال آماده‌سازی</span><strong>{formatNumber(data.metrics.processingOrders)}</strong></article>
              <article><Truck size={22} /><span>ارسال‌شده</span><strong>{formatNumber(data.metrics.shippedOrders)}</strong></article>
              <article><TriangleAlert size={22} /><span>پرداخت ناموفق</span><strong>{formatNumber(data.metrics.failedPayments)}</strong></article>
              <article><RefreshCw size={22} /><span>مرجوعی باز</span><strong>{formatNumber(data.metrics.openReturns)}</strong></article>
              <article><Boxes size={22} /><span>موجودی کم</span><strong>{formatNumber(data.metrics.lowStockProducts)}</strong></article>
            </div>
            <div className="admin-overview-grid">
              <section className="admin-card"><header><h2>آخرین سفارش‌ها</h2><button onClick={() => setActiveTab("orders")}>مشاهده همه</button></header><div className="admin-compact-list">{data.orders.slice(0, 6).map((order) => <div key={order.id}><span><strong dir="ltr">{order.orderNumber}</strong><small>{order.recipientName}</small></span><b>{formatInteger(order.totalToman, "تومان")}</b><i className={`admin-state state-${order.status}`}>{paymentStatusLabel(order.status)}</i></div>)}{data.orders.length === 0 ? <p>هنوز سفارشی ثبت نشده است.</p> : null}</div></section>
              <section className="admin-card"><header><h2>هشدار موجودی</h2><button onClick={() => setActiveTab("products")}>مدیریت موجودی</button></header><div className="admin-stock-list">{lowStock.map((product) => <div key={product.id}><span><strong>{product.title}</strong><small dir="ltr">{product.sku}</small></span><b>{formatNumber(product.availableStock)} عدد</b></div>)}{lowStock.length === 0 ? <p className="admin-ok"><Check size={17} />موجودی همه محصولات مناسب است.</p> : null}</div></section>
            </div>
          </>
        ) : activeTab === "returns" ? (
          <section className="admin-card return-admin-list">
            {returns.map((item) => (
              <ReturnTransitionForm
                key={item.id}
                item={item}
                saving={saving === `return-${item.id}`}
                onError={setError}
                onSubmit={(body) =>
                  save(`return-${item.id}`, () => updateAdminReturn(item.id, body))
                }
              />
            ))}
            {!loading && !error && returns.length === 0 ? <AdminEmptyState kind="returns" /> : null}
          </section>
        ) : null}

      </div>
    </div>
  );
}

function AdminEmptyState({ kind }: { kind: "returns" | "financial" }) {
  return <div className="admin-empty-state" role="status"><span className="admin-empty-icon">{kind === "returns" ? <RotateCcw size={30} /> : <Check size={30} />}</span><h2>{kind === "returns" ? "هنوز درخواست مرجوعی ثبت نشده" : "موردی در انتظار بررسی مالی نیست"}</h2><p>{kind === "returns" ? "درخواست‌های مرجوعی مشتریان پس از ثبت، برای بررسی و پیگیری در این بخش نمایش داده می‌شوند." : "در حال حاضر پروندهٔ مالی بازی وجود ندارد. موارد نیازمند پیگیری پس از ثبت در این بخش نمایش داده می‌شوند."}</p><span className="admin-empty-label">{kind === "returns" ? "۰ درخواست ثبت‌شده" : "۰ پروندهٔ باز"}</span></div>;
}

function ReturnTransitionForm({
  item,
  saving,
  onError,
  onSubmit,
}: {
  item: AdminReturn;
  saving: boolean;
  onError: (message: string) => void;
  onSubmit: (body: {
    status: AdminReturnStatus;
    adminNote: string | null;
    refundReference?: string | null;
    refundAmountRial?: string | null;
    refundError?: string | null;
  }) => Promise<void>;
}) {
  const [selected, setSelected] = useState<AdminReturnStatus | "">("");
  const hasTransitions = item.allowedTransitions.length > 0;

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (!selected || !item.allowedTransitions.includes(selected)) {
          onError("تغییر وضعیت انتخاب‌شده برای این مرجوعی مجاز نیست.");
          return;
        }
        const values = new FormData(event.currentTarget);
        const refundReference = String(
          values.get("refundReference") ?? "",
        ).trim();
        if (selected === "refunded" && !refundReference) {
          onError("برای ثبت بازپرداخت، شماره مرجع بازپرداخت الزامی است.");
          return;
        }
        const refundAmountRial = String(
          values.get("refundAmountRial") ?? "",
        ).trim();
        void onSubmit({
          status: selected,
          adminNote: String(values.get("adminNote") ?? "").trim() || null,
          ...(selected === "refunded"
            ? { refundReference }
            : {}),
          ...(selected === "refund_pending" && refundAmountRial
            ? { refundAmountRial }
            : {}),
          ...(selected === "refund_failed"
            ? {
                refundError:
                  String(values.get("refundError") ?? "").trim() || null,
              }
            : {}),
        });
      }}
    >
      <header>
        <span>
          <strong dir="ltr">{item.orderNumber}</strong>
          <small>{item.recipientName} · {formatDate(item.createdAt)}</small>
        </span>
        <span>
          <b>{item.kind === "cancel" ? "لغو سفارش" : "بازگشت کالا"}</b>
          <small>وضعیت: {paymentStatusLabel(item.status)}</small>
        </span>
      </header>
      <p>{item.reason}</p>
      <div className="return-refund-meta">
        <small>
          مبلغ بازپرداخت: {formatInteger(item.refundAmountRial, "ریال")}
        </small>
        <small>درخواست Refund: {formatDate(item.refundRequestedAt)}</small>
        <small>بازگشت موجودی: {formatDate(item.inventoryRestoredAt)}</small>
        {item.refundReference ? (
          <small dir="ltr">Reference: {item.refundReference}</small>
        ) : null}
        {item.refundError ? <small className="form-error">{item.refundError}</small> : null}
      </div>
      {hasTransitions ? (
        <div>
          <span className="admin-select">
            <select
              name="status"
              value={selected}
              required
              disabled={saving}
              onChange={(event) =>
                setSelected(event.target.value as AdminReturnStatus)
              }
            >
              <option value="" disabled>انتخاب انتقال</option>
              {item.allowedTransitions.map((status) => (
                <option key={status} value={status}>
                  {paymentStatusLabel(status)}
                </option>
              ))}
            </select>
            <ChevronDown size={15} />
          </span>
          {selected === "refund_pending" ? (
            <input
              name="refundAmountRial"
              inputMode="numeric"
              pattern="[1-9][0-9]*"
              defaultValue={item.refundAmountRial ?? ""}
              placeholder="مبلغ بازپرداخت (ریال؛ پیش‌فرض کل سفارش)"
              dir="ltr"
            />
          ) : null}
          {selected === "refunded" ? (
            <input
              name="refundReference"
              defaultValue={item.refundReference ?? ""}
              placeholder="شماره مرجع بازپرداخت"
              dir="ltr"
              required
            />
          ) : null}
          {selected === "refund_failed" ? (
            <input
              name="refundError"
              defaultValue={item.refundError ?? ""}
              placeholder="شرح خطای بازپرداخت"
            />
          ) : null}
          <input
            name="adminNote"
            defaultValue={item.adminNote ?? ""}
            placeholder="یادداشت مدیر"
          />
          <button disabled={saving}>
            <Save size={16} />
            ثبت انتقال
          </button>
        </div>
      ) : (
        <small>این چرخه به وضعیت نهایی رسیده است.</small>
      )}
    </form>
  );
}
