"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { CheckCircle2, ChevronLeft, ChevronRight, CircleDollarSign, ClipboardCheck, CreditCard, RefreshCw, RotateCcw, Search, ShieldCheck, TriangleAlert } from "lucide-react";
import type { components } from "@/lib/generated/api-schema";
import { apiClient } from "@/lib/api-client";
import { formatDate, formatInteger, formatNumber, statusLabel } from "./admin-display";

type Resolution = "paid" | "reversed" | "no_charge_confirmed";
type FinanceRow = components["schemas"]["FinanceRowDto"];
type FinancePage = components["schemas"]["FinancePageDto"];
const paymentStatuses = ["created", "token_requesting", "token_ready", "redirected", "callback_received", "verify_pending", "verifying", "verify_retry_pending", "succeeded", "failed_confirmed", "canceled_confirmed", "expired", "reverse_pending", "reverse_retry_pending", "reversed", "manual_review"];
const resolutionLabels: Record<string, string> = { paid: "پرداخت قطعی", reversed: "برگشت وجه قطعی", no_charge_confirmed: "عدم برداشت وجه، تأییدشده با مستندات" };
const reasons: Record<string, string> = { RECEIPT_RETRY_EXHAUSTED: "نتیجهٔ استعلام بانکی هنوز مشخص نیست", VERIFY_RETRY_EXHAUSTED: "تأیید پرداخت پس از چند تلاش کامل نشده", VERIFY_BUSINESS_RETRY_EXHAUSTED: "بانک تأیید نهایی پرداخت را انجام نداده", REVERSE_RETRY_EXHAUSTED: "برگشت وجه پس از چند تلاش کامل نشده", REVERSE_REFERENCE_MISSING: "اطلاعات مرجع برای برگشت وجه کافی نیست", REVERSE_PREREQUISITE_MISSING: "اطلاعات لازم برای برگشت وجه کامل نیست", UNKNOWN_PAYMENT_PROVIDER: "درگاه پرداخت شناخته نشده", DUPLICATE_SUCCESSFUL_PAYMENT: "پرداخت موفق تکراری نیازمند بررسی است" };
const providerLabel = (value: string) => value === "sep" ? "سامان" : value === "zarinpal" ? "زرین‌پال" : value;

export default function FinanceWorkspace({ kind }: { kind: "payments" | "financial" }) {
  const reviews = kind === "financial";
  const [query, setQuery] = useState("");
  const [term, setTerm] = useState("");
  const [status, setStatus] = useState(reviews ? "open" : "all");
  const [provider, setProvider] = useState("all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [sort, setSort] = useState(reviews ? "oldest" : "newest");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<FinancePage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const lock = useRef(false);
  const sequence = useRef(0);
  const load = useCallback(async (signal?: AbortSignal) => {
    const request = ++sequence.current; setLoading(true); setError("");
    if (from && to && from > to) { setError("تاریخ شروع باید قبل از تاریخ پایان باشد."); setData(null); setLoading(false); return; }
    const params = new URLSearchParams({ page: String(page), q: term, status, provider, sort, ...(from ? { from } : {}), ...(to ? { to } : {}) });
    try {
      const result = await apiClient<FinancePage>(`admin/${reviews ? "financial-reviews/search" : "payment-attempts"}?${params}`, { cache: "no-store", signal });
      if (!result || !Array.isArray(result.items) || !result.summary) throw new Error("پاسخ سرویس مالی کامل نیست.");
      if (!signal?.aborted && request === sequence.current) {
        const last = Math.max(1, Math.ceil(result.total / result.pageSize));
        if (page > last) { setPage(last); return; }
        setData(result);
      }
    } catch (cause) { if (!signal?.aborted && request === sequence.current) { setData(null); setError(cause instanceof Error ? cause.message : "دریافت اطلاعات مالی ناموفق بود."); } }
    finally { if (!signal?.aborted && request === sequence.current) setLoading(false); }
  }, [reviews, page, term, status, provider, sort, from, to]);
  useEffect(() => { const controller = new AbortController(); const timer = setTimeout(() => { void load(controller.signal); }, 0); return () => { clearTimeout(timer); controller.abort(); }; }, [load]);
  useEffect(() => { const timer = setTimeout(() => { setTerm(query.trim()); setPage(1); }, 350); return () => clearTimeout(timer); }, [query]);
  const reset = () => { setQuery(""); setTerm(""); setStatus(reviews ? "open" : "all"); setProvider("all"); setFrom(""); setTo(""); setPage(1); };
  const act = async (item: FinanceRow, action: "reconcile" | "reverse" | "resolve", payload?: { resolution: Resolution; note: string }) => {
    if (lock.current) return false;
    if (action === "reverse" && !window.confirm(`درخواست برگشت وجه تلاش ${item.attemptNumber} برای سفارش ${item.orderNumber} ارسال شود؟ مبلغ ${formatInteger(item.amountRial, "ریال")} است. این عملیات جایگزین مرجوعی سفارش نیست.`)) return false;
    if (action === "resolve" && !window.confirm(`پرونده با نتیجهٔ «${resolutionLabels[payload!.resolution]}» بسته شود؟ یادداشت و تصمیم شما در سوابق حسابرسی ثبت می‌شود.`)) return false;
    lock.current = true; setBusy(item.id); setError(""); setNotice("");
    try {
      const result = await apiClient<{ status?: string; outcome?: string }>(action === "resolve" ? `admin/financial-reviews/${item.id}/resolve` : `admin/payments/${item.attemptId}/${action}`, { method: "POST", ...(payload ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) } : {}) });
      const outcomeLabels: Record<string, string> = { reversed: "برگشت وجه تأیید شد.", retry: "نتیجه هنوز قطعی نیست؛ تلاش مجدد در صف قرار گرفت.", manual_review: "نتیجه نیازمند بررسی مالی است.", noop: "عملیات بانکی جدیدی اجرا نشد؛ وضعیت فعلی را بررسی کنید." };
      setNotice(action === "resolve" ? "نتیجهٔ بررسی ثبت و پرونده بسته شد." : action === "reverse" ? outcomeLabels[result.outcome ?? "noop"] ?? "درخواست بررسی شد؛ وضعیت فعلی را بررسی کنید." : `استعلام انجام شد؛ وضعیت فعلی: ${statusLabel(result.status ?? item.status)}.`);
      await load(); return true;
    } catch (cause) { setError(cause instanceof Error ? cause.message : "عملیات انجام نشد. وضعیت را تازه‌سازی کنید."); return false; }
    finally { lock.current = false; setBusy(null); }
  };
  const filtered = Boolean(term || provider !== "all" || from || to || status !== (reviews ? "open" : "all"));
  const filterChange = (setter: (value: string) => void, value: string) => { setter(value); setPage(1); };
  return <div className="admin-main management-workspace finance-workspace">
    <header className="admin-topbar"><div><span className="eyebrow">مدیریت مالی فروشگاه رداستون</span><h1>{reviews ? "بررسی مالی" : "تلاش‌های پرداخت"}</h1><p>{reviews ? "پیگیری مغایرت‌ها، ثبت تصمیم و مشاهدهٔ سوابق رسیدگی" : "پیگیری وضعیت تراکنش‌ها و نتیجهٔ واقعی درگاه‌های پرداخت"}</p></div><div className="management-header-actions"><button className="admin-refresh" disabled={loading || busy !== null} onClick={() => void load()}><RefreshCw size={17} className={loading ? "is-spinning" : ""} />تازه‌سازی</button><Link className="button button-light" href={reviews ? "/admin?tab=payments" : "/admin?tab=financial"}>{reviews ? <CreditCard size={18} /> : <ClipboardCheck size={18} />}{reviews ? "تلاش‌های پرداخت" : "پرونده‌های مالی"}</Link></div></header>
    <section className="management-toolbar finance-toolbar" aria-label="جستجو و فیلتر مالی"><label className="management-query"><span>جستجو</span><div><Search size={18} /><input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="سفارش، مشتری، موبایل، مرجع بانکی یا کد خطا" maxLength={100} disabled={busy !== null} /></div></label><label>وضعیت<select aria-label="وضعیت" value={status} disabled={busy !== null} onChange={(e) => filterChange(setStatus, e.target.value)}><option value="all">{reviews ? "همه پرونده‌ها" : "همه وضعیت‌ها"}</option>{reviews ? <><option value="open">باز؛ نیازمند رسیدگی</option><option value="resolved">بسته‌شده</option></> : paymentStatuses.map((value) => <option key={value} value={value}>{statusLabel(value)}</option>)}</select></label><label>درگاه<select aria-label="درگاه" value={provider} disabled={busy !== null} onChange={(e) => filterChange(setProvider, e.target.value)}><option value="all">همه درگاه‌ها</option><option value="sep">سامان</option><option value="zarinpal">زرین‌پال</option></select></label><label>از تاریخ (میلادی)<input type="date" dir="ltr" value={from} max={to || undefined} disabled={busy !== null} onChange={(e) => filterChange(setFrom, e.target.value)} /></label><label>تا تاریخ (میلادی)<input type="date" dir="ltr" value={to} min={from || undefined} disabled={busy !== null} onChange={(e) => filterChange(setTo, e.target.value)} /></label><label>مرتب‌سازی<select aria-label="مرتب‌سازی" value={sort} disabled={busy !== null} onChange={(e) => filterChange(setSort, e.target.value)}><option value="newest">جدیدترین</option><option value="oldest">قدیمی‌ترین</option></select></label><p className="finance-filter-note">بازهٔ تاریخ براساس زمان تهران و تاریخ ثبت {reviews ? "پرونده" : "تلاش پرداخت"} است.</p></section>
    {notice && <p className="support-notice" role="status"><CheckCircle2 size={18} />{notice}</p>}
    {error && <div className="management-error" role="alert"><TriangleAlert size={22} /><div><strong>عملیات کامل نشد</strong><p>{error}</p></div><button disabled={loading || busy !== null} onClick={() => void load()}>تلاش دوباره</button></div>}
    {loading ? <div className="management-loading" role="status"><RefreshCw size={26} className="is-spinning" /><strong>در حال دریافت اطلاعات مالی…</strong><p>وضعیت ثبت‌شده در سرویس پرداخت خوانده می‌شود.</p></div> : data && <>
      <div className="finance-metrics" aria-label="خلاصهٔ نتایج فیلترشده"><article><CreditCard size={21} /><span>{reviews ? "پرونده‌های این فیلتر" : "تلاش‌های این فیلتر"}</span><strong>{formatNumber(data.total)}</strong></article>{reviews ? <><article><ClipboardCheck size={21} /><span>باز؛ نیازمند رسیدگی</span><strong>{formatNumber(data.summary.open)}</strong></article><article><ShieldCheck size={21} /><span>بسته‌شده</span><strong>{formatNumber(data.summary.resolved)}</strong></article></> : <><article><CheckCircle2 size={21} /><span>پرداخت موفق</span><strong>{formatNumber(data.summary.succeeded)}</strong></article><article><TriangleAlert size={21} /><span>بررسی مالی یا برگشت در انتظار</span><strong>{formatNumber(data.summary.attention)}</strong></article><article><CircleDollarSign size={21} /><span>ناموفق، لغو یا منقضی</span><strong>{formatNumber(data.summary.failed)}</strong></article></>}</div>
      <div className="management-result"><strong>{formatNumber(data.total)} {reviews ? "پرونده" : "تلاش پرداخت"}</strong><span>آخرین دریافت: {formatDate(data.checkedAt)}</span></div>
      {data.items.length === 0 ? <div className="admin-empty-state"><span className="admin-empty-icon">{reviews ? <ShieldCheck size={30} /> : <CreditCard size={30} />}</span><h2>{filtered ? "نتیجه‌ای با این فیلترها پیدا نشد" : reviews ? "موردی در انتظار بررسی مالی نیست" : "هنوز تلاشی برای پرداخت ثبت نشده"}</h2><p>{filtered ? "عبارت جستجو یا فیلترهای وضعیت، درگاه و تاریخ را تغییر دهید." : reviews ? "مغایرت‌های نیازمند رسیدگی پس از ثبت در سرویس پرداخت، اینجا نمایش داده می‌شوند." : "وقتی مشتری پرداخت سفارش را آغاز کند، وضعیت و نتیجهٔ هر تلاش در این بخش ثبت می‌شود."}</p>{filtered ? <button className="button button-light" onClick={reset}>پاک‌کردن فیلترها</button> : reviews ? <button className="button button-light" onClick={() => filterChange(setStatus, "resolved")}>مشاهدهٔ پرونده‌های بسته‌شده</button> : <Link className="button button-light" href="/admin?tab=orders">مدیریت سفارش‌ها</Link>}</div> : <div className="management-list">{data.items.map((item) => <FinanceCard key={item.id} item={item} reviews={reviews} busy={busy} onAction={act} />)}</div>}
      {data.total > 0 && <nav className="management-pagination" aria-label="صفحه‌بندی مالی"><button disabled={page === 1 || busy !== null} onClick={() => setPage((value) => value - 1)}><ChevronRight size={17} />قبلی</button><span>صفحه {formatNumber(page)} از {formatNumber(Math.ceil(data.total / data.pageSize))}</span><button disabled={page * data.pageSize >= data.total || busy !== null} onClick={() => setPage((value) => value + 1)}>بعدی<ChevronLeft size={17} /></button></nav>}
    </>}
  </div>;
}

function FinanceCard({ item, reviews, busy, onAction }: { item: FinanceRow; reviews: boolean; busy: string | null; onAction: (item: FinanceRow, action: "reconcile" | "reverse" | "resolve", payload?: { resolution: Resolution; note: string }) => Promise<boolean> }) {
  const [resolution, setResolution] = useState("");
  const [note, setNote] = useState("");
  const closed = reviews && item.reviewStatus === "resolved";
  return <article className="management-order finance-card"><header><span className="finance-provider-icon"><CreditCard size={23} /></span><div><h2><bdi>{item.orderNumber}</bdi></h2><p>{providerLabel(item.provider)} · تلاش {formatNumber(item.attemptNumber)} · {formatDate(item.createdAt)}</p></div><span className={`management-badge ${closed ? "is-green" : reviews ? "is-warning" : `state-${item.status}`}`}>{reviews ? closed ? "پرونده بسته‌شده" : "نیازمند رسیدگی" : statusLabel(item.status)}</span><strong className="management-order-total">{formatInteger(item.amountRial, "ریال")}</strong></header>
    {reviews && <div className="finance-reason"><TriangleAlert size={18} /><span>{reasons[item.reason ?? ""] ?? "این پرداخت برای بررسی و تصمیم‌گیری به ادمین ارجاع شده است."}</span></div>}
    <dl className="management-order-summary finance-summary"><div><dt>مشتری</dt><dd>{item.recipientName}<small><bdi>{item.phone}</bdi></small></dd></div><div><dt>وضعیت تلاش پرداخت</dt><dd>{statusLabel(item.status)}</dd></div><div><dt>مرجع بانکی</dt><dd><bdi>{item.referenceNumber ?? "ثبت نشده"}</bdi></dd></div><div><dt>شماره مرجع بازیابی (RRN)</dt><dd><bdi>{item.rrn ?? "ثبت نشده"}</bdi></dd></div><div><dt>شماره پیگیری بانک</dt><dd><bdi>{item.traceNumber ?? "ثبت نشده"}</bdi></dd></div><div><dt>{item.paidAt ? "زمان پرداخت" : "زمان پیگیری بعدی"}</dt><dd>{formatDate(item.paidAt ?? item.nextRetryAt)}</dd></div></dl>
    {(item.errorCode || item.errorMessage) && <div className="finance-error-detail"><strong>{item.status === "succeeded" ? "آخرین گزارش ثبت‌شده" : "گزارش سرویس پرداخت"}</strong>{item.errorMessage && <p>{item.errorMessage}</p>}{item.errorCode && <small><bdi>{item.errorCode}</bdi></small>}</div>}
    <details className="finance-audit"><summary>شناسه‌ها و جزئیات پیگیری</summary><dl><div><dt>شناسه تلاش پرداخت</dt><dd><bdi>{item.attemptId}</bdi></dd></div>{reviews && <div><dt>شناسه پرونده</dt><dd><bdi>{item.id}</bdi></dd></div>}<div><dt>دفعات تأیید / برگشت</dt><dd>{formatNumber(item.verifyAttemptCount)} / {formatNumber(item.reverseAttemptCount)}</dd></div>{item.reason && <div><dt>کد ارجاع</dt><dd><bdi>{item.reason}</bdi></dd></div>}</dl>{reviews && item.details != null && <pre dir="ltr">{JSON.stringify(item.details, null, 2)}</pre>}</details>
    {closed ? <section className="finance-resolved"><CheckCircle2 size={22} /><div><h3>{resolutionLabels[item.resolution ?? ""] ?? "نتیجهٔ رسیدگی ثبت شده"}</h3><p>{item.resolutionNote}</p><small>بسته‌شدن: {formatDate(item.resolvedAt)}{item.resolvedByName ? ` · ${item.resolvedByName}` : ""}</small></div></section> : <>
      <footer className="finance-actions"><button className="button button-light" disabled={busy !== null || !item.actions.canReconcile} onClick={() => void onAction(item, "reconcile")}><RefreshCw size={17} />{busy === item.id ? "در حال انجام…" : "استعلام و تطبیق پرداخت"}</button><button className="button finance-reverse" disabled={busy !== null || !item.actions.canReverse} onClick={() => void onAction(item, "reverse")}><RotateCcw size={17} />درخواست برگشت وجه</button></footer>
      <p className="finance-action-note">{item.actions.canReverse ? "برگشت وجه با تأیید بانک قطعی می‌شود؛ وضعیت در انتظار به معنی بازگشت موفق نیست." : "برگشت پرداخت اصلی سفارش از مسیر مرجوعی انجام می‌شود. عملیات نامعتبر برای وضعیت فعلی غیرفعال است."}</p>
      {reviews && <form className="finance-resolution" onSubmit={(event) => { event.preventDefault(); if (!resolution || note.trim().length < 3) return; void onAction(item, "resolve", { resolution: resolution as Resolution, note: note.trim() }).then((ok) => { if (ok) { setNote(""); setResolution(""); } }); }}><fieldset disabled={busy !== null}><h3><ClipboardCheck size={18} />ثبت نتیجهٔ رسیدگی</h3><label>نتیجه<select aria-label="نتیجه" required value={resolution} onChange={(e) => setResolution(e.target.value)}><option value="">نتیجهٔ تأییدشده را انتخاب کنید</option>{item.actions.resolutions.map((value) => <option key={value} value={value}>{resolutionLabels[value]}</option>)}</select></label><label>یادداشت و مستند تصمیم<textarea required rows={3} minLength={3} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} placeholder="نتیجهٔ پیگیری بانک و دلیل تصمیم را وارد کنید" /></label><small>پرداخت یا برگشت وجه قطعی تنها پس از ثبت تأیید بانکی قابل انتخاب است. تأیید عدم برداشت به مستند معتبر نیاز دارد.</small><button className="button button-primary" type="submit" disabled={busy !== null || !resolution || note.trim().length < 3}><ShieldCheck size={17} />ثبت نتیجه و بستن پرونده</button></fieldset></form>}
    </>}
  </article>;
}
