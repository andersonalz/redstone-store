"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { Boxes, CheckCircle2, ChevronLeft, ChevronRight, Download, Package, Pencil, Plus, RefreshCw, Save, Search, ShoppingBag, TriangleAlert, Truck } from "lucide-react";
import { apiClient } from "@/lib/api-client";
import { transitionAdminOrder, updateAdminProduct, type AdminOverviewDto, type UpdateOrderTransition } from "@/lib/admin-api";
import OrderTransitionForm from "./OrderTransitionForm";
import { formatDate, formatInteger, formatNumber, statusLabel } from "./admin-display";

type Product = AdminOverviewDto["products"][number] & { updatedAt: string };
type Order = AdminOverviewDto["orders"][number];
type Page = { items: (Product | Order)[]; total: number; page: number; pageSize: number };
type OrderDetail = { orderNumber: string; province: string; city: string; address: string; postalCode: string; unit: string; shippingMethod: string; subtotalToman: string; shippingToman: string; discountToman: string; totalToman: string; items: { id: number; title: string; sku: string; quantity: number; unitPriceToman: string }[] };
const filters = {
  products: { all: "همه محصولات", published: "منتشرشده", draft: "پیش‌نویس", low: "موجودی کم", out: "ناموجود" },
  orders: { all: "همه سفارش‌ها", pending_payment: "در انتظار پرداخت", paid: "پرداخت‌شده", processing: "در حال آماده‌سازی", shipped: "ارسال‌شده", delivered: "تحویل‌شده", canceled: "لغوشده", expired: "منقضی‌شده", payment_resolution_required: "نیازمند بررسی مالی", refund_pending: "در انتظار بازپرداخت", refunded: "بازپرداخت‌شده" },
};

export default function ManagementWorkspace({ kind }: { kind: "orders" | "products" }) {
  const [query, setQuery] = useState("");
  const [term, setTerm] = useState("");
  const [status, setStatus] = useState("all");
  const [sort, setSort] = useState("newest");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Page | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [saving, setSaving] = useState<string | number | null>(null);
  const [version, setVersion] = useState(0);
  const lock = useRef(false);
  const sequence = useRef(0);
  const load = useCallback(async (signal?: AbortSignal) => {
    const request = ++sequence.current; setLoading(true); setError("");
    try {
      const result = await apiClient<Page>(`admin/${kind}?page=${page}&q=${encodeURIComponent(term)}&status=${status}&sort=${sort}`, { cache: "no-store", signal });
      if (!signal?.aborted && request === sequence.current) {
        if (result.items.length === 0 && result.total > 0 && page > Math.ceil(result.total / result.pageSize)) { setPage(Math.max(1, Math.ceil(result.total / result.pageSize))); return; }
        setData(result);
      }
    } catch (cause) { if (!signal?.aborted && request === sequence.current) { setData(null); setError(cause instanceof Error ? cause.message : "دریافت اطلاعات انجام نشد."); } }
    finally { if (!signal?.aborted && request === sequence.current) setLoading(false); }
  }, [kind, page, term, status, sort]);
  useEffect(() => {
    const controller = new AbortController(); const timer = setTimeout(() => { void load(controller.signal); }, 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [load]);
  useEffect(() => {
    const timer = setTimeout(() => { setTerm(query.trim()); setPage(1); }, 350);
    return () => clearTimeout(timer);
  }, [query]);
  const mutate = async (id: string | number, action: () => Promise<unknown>) => {
    if (lock.current) return; lock.current = true; setSaving(id); setError(""); setNotice("");
    try { await action(); setNotice(kind === "products" ? "تغییرات محصول ذخیره شد." : "وضعیت سفارش به‌روزرسانی شد."); setVersion((value) => value + 1); await load(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "ذخیره انجام نشد. دوباره تلاش کنید."); }
    finally { lock.current = false; setSaving(null); }
  };
  const updateOrder = async (order: Order, form: HTMLFormElement) => {
    const values = new FormData(form); const target = String(values.get("status")) as UpdateOrderTransition["status"];
    if (["canceled", "expired"].includes(target) && !window.confirm(`وضعیت سفارش ${order.orderNumber} به «${statusLabel(target)}» تغییر کند؟`)) return;
    const shippedAt = String(values.get("shippedAt") ?? "");
    if (target === "shipped" && !Number.isFinite(Date.parse(shippedAt))) { setError("زمان ارسال معتبر نیست."); return; }
    await mutate(order.id, () => transitionAdminOrder(order.id, { status: target, ...(target === "shipped" ? { carrier: String(values.get("carrier")).trim(), trackingCode: String(values.get("trackingCode")).trim(), shippedAt: new Date(shippedAt).toISOString() } : {}) }));
  };
  const hasFilters = Boolean(term || status !== "all");
  return <div className="admin-main management-workspace">
    <header className="admin-topbar"><div><span className="eyebrow">مدیریت فروشگاه رداستون</span><h1>{kind === "products" ? "محصولات و موجودی" : "مدیریت سفارش‌ها"}</h1><p>{kind === "products" ? "کاتالوگ، قیمت‌گذاری و کنترل موجودی فروشگاه" : "پیگیری سفارش از ثبت تا تحویل به مشتری"}</p></div><div className="management-header-actions"><button className="admin-refresh" disabled={loading || saving !== null} onClick={() => void load()}><RefreshCw size={17} className={loading ? "is-spinning" : ""} />تازه‌سازی</button>{kind === "products" ? <><Link className="button button-primary" href="/admin/products/new"><Plus size={18} />محصول جدید</Link><Link className="button button-light" href="/admin/categories">مدیریت دسته‌ها</Link></> : <a className="button button-light" href="/api/admin/orders/export" title="خروجی حداکثر ۵۰۰۰ سفارش آخر، شامل همهٔ وضعیت‌ها"><Download size={18} />خروجی سفارش‌ها</a>}</div></header>
    <section className="management-toolbar" aria-label="جستجو و فیلتر"><label className="management-query"><span>جستجو</span><div><Search size={18} /><input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={kind === "products" ? "نام، کد کالا یا دسته‌بندی" : "شماره سفارش، نام مشتری یا موبایل"} maxLength={100} disabled={saving !== null} /></div></label><label>وضعیت<select disabled={saving !== null} value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>{Object.entries(filters[kind]).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label><label>مرتب‌سازی<select disabled={saving !== null} value={sort} onChange={(e) => { setSort(e.target.value); setPage(1); }}><option value="newest">جدیدترین</option><option value="oldest">قدیمی‌ترین</option>{kind === "products" && <><option value="price_asc">قیمت: کم به زیاد</option><option value="price_desc">قیمت: زیاد به کم</option><option value="stock_asc">کمترین موجودی قابل فروش</option></>}</select></label></section>
    {notice && <p className="support-notice" role="status"><CheckCircle2 size={18} />{notice}</p>}
    {error && <div className="management-error" role="alert"><TriangleAlert size={22} /><div><strong>عملیات کامل نشد</strong><p>{error}</p></div><button onClick={() => void load()} disabled={loading}>تلاش دوباره</button></div>}
    {loading ? <div className="management-loading" role="status"><RefreshCw size={26} className="is-spinning" /><strong>در حال دریافت {kind === "products" ? "محصولات" : "سفارش‌ها"}…</strong><p>اطلاعات به‌روز فروشگاه در حال بارگذاری است.</p></div> : data && <>
      <div className="management-result"><strong>{formatNumber(data.total)} {kind === "products" ? "محصول" : "سفارش"}{hasFilters ? " مطابق فیلتر" : " در فروشگاه"}</strong><span>هر صفحه حداکثر ۲۰ مورد</span></div>
      {data.items.length === 0 ? <div className="admin-empty-state"><span className="admin-empty-icon">{kind === "products" ? <Boxes size={30} /> : <ShoppingBag size={30} />}</span><h2>{hasFilters ? "نتیجه‌ای با این فیلترها پیدا نشد" : kind === "products" ? "کاتالوگ فروشگاه هنوز خالی است" : "هنوز سفارشی ثبت نشده است"}</h2><p>{hasFilters ? "عبارت جستجو یا فیلتر وضعیت را تغییر دهید." : kind === "products" ? "اولین محصول را بسازید و اطلاعات، تصاویر و موجودی آن را ثبت کنید." : "سفارش‌های مشتریان پس از ثبت در فروشگاه، اینجا برای پیگیری و ارسال نمایش داده می‌شوند."}</p>{hasFilters ? <button className="button button-light" onClick={() => { setQuery(""); setTerm(""); setStatus("all"); setPage(1); }}>پاک‌کردن فیلترها</button> : kind === "products" ? <Link className="button button-primary" href="/admin/products/new"><Plus size={18} />ساخت اولین محصول</Link> : <Link className="button button-light" href="/shop">مشاهده فروشگاه</Link>}</div> : <div className="management-list" aria-label={kind === "products" ? "فهرست محصولات" : "فهرست سفارش‌ها"}>{data.items.map((item) => kind === "products" ? <ProductRow key={`${item.id}-${version}`} product={item as Product} disabled={saving !== null} saving={saving === item.id} onSave={mutate} /> : <OrderRow key={`${item.id}-${version}`} order={item as Order} disabled={saving !== null} saving={saving === item.id} onSubmit={updateOrder} />)}</div>}
      {data.total > 0 && <nav className="management-pagination" aria-label="صفحه‌بندی"><button disabled={page === 1 || saving !== null} onClick={() => setPage((value) => value - 1)}><ChevronRight size={17} />قبلی</button><span>صفحه {formatNumber(page)} از {formatNumber(Math.max(1, Math.ceil(data.total / data.pageSize)))}</span><button disabled={page * data.pageSize >= data.total || saving !== null} onClick={() => setPage((value) => value + 1)}>بعدی<ChevronLeft size={17} /></button></nav>}
    </>}
  </div>;
}

function ProductRow({ product, disabled, saving, onSave }: { product: Product; disabled: boolean; saving: boolean; onSave: (id: number, action: () => Promise<unknown>) => Promise<void> }) {
  const [failedImage, setFailedImage] = useState(false);
  const [price, setPrice] = useState(String(product.priceToman));
  const [stock, setStock] = useState(String(product.stock));
  const [published, setPublished] = useState(product.published);
  const dirty = price !== String(product.priceToman) || stock !== String(product.stock) || published !== product.published;
  return <article className="management-product"><header><span className="management-product-image">{product.mainImage && !failedImage ? <Image src={product.mainImage} alt={product.title} width={72} height={72} unoptimized onError={() => setFailedImage(true)} /> : <Package size={28} />}</span><div><h2>{product.title}</h2><p>{product.categoryLabel} · <bdi>{product.sku}</bdi></p></div><span className={`management-badge ${product.published ? "is-green" : "is-neutral"}`}>{product.published ? "منتشرشده" : "پیش‌نویس"}</span></header><div className="management-stock"><span className={product.availableStock === 0 ? "is-warning" : ""}><Boxes size={16} />قابل فروش: <strong>{formatNumber(product.availableStock)}</strong></span><span>رزرو پرداخت: {formatNumber(product.reservedStock)}</span><span>آخرین ویرایش: {formatDate(product.updatedAt)}</span></div><form onSubmit={(event) => { event.preventDefault(); if (!dirty) return; void onSave(product.id, () => updateAdminProduct(product.id, { priceToman: Number(price), stock: Number(stock), published, expectedUpdatedAt: product.updatedAt })); }}><fieldset disabled={disabled}><div className="management-product-fields"><label>قیمت (تومان)<input name="priceToman" type="number" dir="ltr" required min={0} max={2147483647} step={1} value={price} onChange={(e) => setPrice(e.target.value)} /><small>{formatNumber(Number(price))} تومان</small></label><label>موجودی کل<input name="stock" type="number" dir="ltr" required min={product.reservedStock} max={2147483647} step={1} value={stock} onChange={(e) => setStock(e.target.value)} /><small>حداقل برابر تعداد رزروشده</small></label><label className="management-publish"><input name="published" type="checkbox" checked={published} onChange={(e) => setPublished(e.target.checked)} />نمایش در فروشگاه</label></div><footer><Link className="button button-light" href={`/admin/products/${product.id}/edit`}><Pencil size={16} />ویرایش کامل</Link><button className="button button-primary" disabled={disabled || !dirty} type="submit"><Save size={16} />{saving ? "در حال ذخیره…" : "ذخیره تغییرات"}</button>{dirty && <span className="management-unsaved">تغییرات ذخیره نشده</span>}</footer></fieldset></form></article>;
}

function OrderRow({ order, disabled, saving, onSubmit }: { order: Order; disabled: boolean; saving: boolean; onSubmit: (order: Order, form: HTMLFormElement) => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [detail, setDetail] = useState<OrderDetail | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const inspect = async () => { if (open && !error) { setOpen(false); return; } setOpen(true); if (detail) return; setLoading(true); setError(""); try { setDetail(await apiClient<OrderDetail>(`admin/orders/${order.id}/details`, { cache: "no-store" })); } catch (cause) { setError(cause instanceof Error ? cause.message : "دریافت جزئیات ناموفق بود."); } finally { setLoading(false); } };
  return <article className="management-order"><header><div><h2><bdi>{order.orderNumber}</bdi></h2><time dateTime={order.createdAt}>{formatDate(order.createdAt)}</time></div><span className={`management-badge state-${order.status}`}>{statusLabel(order.status)}</span><strong className="management-order-total">{formatInteger(order.totalToman, "تومان")}</strong></header><dl className="management-order-summary"><div><dt>مشتری</dt><dd>{order.recipientName}</dd></div><div><dt>شماره تماس</dt><dd><a href={`tel:${order.phone}`}><bdi>{order.phone}</bdi></a></dd></div><div><dt>وضعیت پرداخت</dt><dd>{statusLabel(order.paymentStatus)}</dd></div>{order.trackingCode && <div><dt>رهگیری ارسال</dt><dd>{order.carrier} · <bdi>{order.trackingCode}</bdi></dd></div>}</dl><footer><button className="button button-light" type="button" aria-expanded={open} aria-controls={`order-detail-${order.id}`} onClick={() => void inspect()}>{open ? "بستن جزئیات" : "جزئیات و اقلام سفارش"}</button><fieldset disabled={disabled} className="management-order-action"><OrderTransitionForm order={order} saving={saving} onSubmit={onSubmit} /></fieldset></footer>{open && <section className="management-order-detail" id={`order-detail-${order.id}`} aria-label={`جزئیات ${order.orderNumber}`}>{loading && <p role="status">در حال دریافت جزئیات…</p>}{error && <p role="alert">{error}<button onClick={() => void inspect()}>تلاش دوباره</button></p>}{detail && <><h3><Truck size={18} />نشانی تحویل</h3><p>{detail.province}، {detail.city}، {detail.address}{detail.unit ? `، واحد ${detail.unit}` : ""}</p><p>کدپستی: <bdi>{detail.postalCode}</bdi></p><h3>اقلام سفارش</h3><ul>{detail.items.map((item) => <li key={item.id}><span><strong>{item.title}</strong><small><bdi>{item.sku}</bdi></small></span><span>{formatNumber(item.quantity)} عدد × {formatInteger(item.unitPriceToman, "تومان")}</span></li>)}</ul><dl className="management-order-summary"><div><dt>جمع کالاها</dt><dd>{formatInteger(detail.subtotalToman, "تومان")}</dd></div><div><dt>هزینه ارسال</dt><dd>{formatInteger(detail.shippingToman, "تومان")}</dd></div><div><dt>تخفیف</dt><dd>{formatInteger(detail.discountToman, "تومان")}</dd></div></dl></>}</section>}</article>;
}
