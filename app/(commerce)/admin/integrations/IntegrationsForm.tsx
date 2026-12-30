"use client";

import { CheckCircle2, CircleAlert, CreditCard, RefreshCw, ShieldCheck } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { apiClient } from "@/lib/api-client";

type IntegrationStatus = {
  editable: Record<string, string>;
  configured: Record<string, boolean>;
  checkedAt: string;
  environment: string;
  defaultGateway: string;
  enabled: { sep: boolean; zarinpal: boolean };
  callbackConfigured: boolean;
};
const gateways = [
  { id: "sep", title: "درگاه سامان", fields: [["sep_terminal_id", "شناسه ترمینال"], ["sep_merchant_id", "شناسه پذیرنده"], ["sep_username", "نام کاربری"], ["sep_password", "رمز درگاه"]] },
  { id: "zarinpal", title: "زرین‌پال", fields: [["zarinpal_merchant_id", "شناسه پذیرنده"]] },
] as const;

export default function IntegrationsForm() {
  const [data, setData] = useState<IntegrationStatus | null>(null);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true); setError("");
    try {
      const result = await apiClient<IntegrationStatus>("admin/integrations", { cache: "no-store", signal });
      if (!result.configured || !result.enabled || !result.checkedAt) throw new Error("پاسخ وضعیت درگاه کامل نیست. سرویس بک‌اند را به‌روز کنید.");
      if (!signal?.aborted) { setData(result); setDraft(result.editable ?? {}); }
    } catch (cause) {
      if (!signal?.aborted) { setData(null); setError(cause instanceof Error ? cause.message : "دریافت وضعیت انجام نشد."); }
    } finally { if (!signal?.aborted) setLoading(false); }
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => { void load(controller.signal); }, 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [load]);
  const save = async (event: React.FormEvent) => {
    event.preventDefault(); if (saving) return;
    setSaving(true); setError(""); setNotice("");
    const values = Object.fromEntries(Object.entries(draft).filter(([key, value]) => key in (data?.editable ?? {}) || value.trim()));
    try {
      await apiClient("admin/integrations", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ values }) });
      await load(); setNotice("تنظیمات ذخیره و روی سرویس پرداخت اعمال شد.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "ذخیره تنظیمات انجام نشد."); }
    finally { setSaving(false); }
  };
  const change = (key: string, value: string) => { setDraft((current) => ({ ...current, [key]: value })); setNotice(""); };
  return <section className="integration-page" aria-busy={loading}>
    <header className="integration-header"><div><span className="eyebrow">تنظیمات پرداخت فروشگاه</span><h1>درگاه پرداخت</h1><p>وضعیت فعلی درگاه‌ها براساس تنظیمات سرویس پرداخت</p></div><button className="admin-refresh" disabled={loading || saving} onClick={() => void load()}><RefreshCw size={17} className={loading ? "is-spinning" : ""} />تازه‌سازی</button></header>
    {notice && <p className="support-notice" role="status">{notice}</p>}
    {error && <div className="admin-alert" role="alert"><CircleAlert size={20} /><span>{error}</span><button className="button button-light" onClick={() => void load()}>تلاش دوباره</button></div>}
    {loading && <div className="integration-loading" role="status"><RefreshCw size={24} className="is-spinning" /><strong>در حال دریافت وضعیت درگاه‌ها</strong><span>اطلاعات از سرویس پرداخت خوانده می‌شود.</span></div>}
    {data && !loading && <>
      <div className="integration-overview"><span>محیط پرداخت<strong>{data.environment === "production" ? "عملیاتی" : data.environment === "sandbox" ? "آزمایشی" : "نامشخص"}</strong></span><span>درگاه پیش‌فرض<strong>{data.defaultGateway === "sep" ? "سامان" : data.defaultGateway === "zarinpal" ? "زرین‌پال" : "نامشخص"}</strong></span><span>آدرس بازگشت<strong>{data.callbackConfigured ? "تنظیم شده" : "تنظیم نشده"}</strong></span></div>
      <div className="integration-gateways">{gateways.map((gateway) => {
        const complete = gateway.fields.every(([key]) => data.configured[key] === true);
        const enabled = data.enabled[gateway.id];
        return <section className="integration-card" key={gateway.id}><header><span className="integration-icon"><CreditCard size={24} /></span><div><h2>{gateway.title}</h2><p>{enabled ? "فعال در سرویس پرداخت" : "غیرفعال در سرویس پرداخت"}</p></div><span className={`integration-badge ${enabled && complete ? "is-ready" : "is-pending"}`}>{!enabled ? "غیرفعال" : complete ? "پیکربندی کامل" : "پیکربندی ناقص"}</span></header><dl className="integration-status-list">{gateway.fields.map(([key, label]) => <div key={key}><dt>{label}</dt><dd className={data.configured[key] ? "is-configured" : "is-missing"}>{data.configured[key] ? <CheckCircle2 size={17} /> : <CircleAlert size={17} />}{data.configured[key] ? "تنظیم شده" : "تنظیم نشده"}</dd></div>)}</dl><p className="integration-card-note">{enabled && complete ? "تنظیمات لازم ثبت شده‌اند. وضعیت اتصال بانکی با انجام تراکنش مشخص می‌شود." : !enabled ? "برای استفاده، این درگاه باید در تنظیمات سرویس پرداخت فعال شود." : "برای استفاده، تنظیمات ناقص سرویس پرداخت را تکمیل کنید."}</p></section>;
      })}</div>
      <form className="integration-card integration-editor" onSubmit={save}>
        <header><span className="integration-icon"><ShieldCheck size={24} /></span><div><h2>ویرایش تنظیمات پرداخت</h2><p>تغییرات پس از ذخیره اعمال می‌شوند؛ نیازی به راه‌اندازی مجدد سرور نیست.</p></div></header>
        <fieldset disabled={saving}><div className="integration-fields">
          <label>محیط پرداخت<select value={draft.PAYMENT_ENVIRONMENT ?? "sandbox"} onChange={(e) => change("PAYMENT_ENVIRONMENT", e.target.value)}><option value="sandbox">آزمایشی</option><option value="production">عملیاتی</option></select></label>
          <label>درگاه پیش‌فرض<select value={draft.PAYMENT_DEFAULT_GATEWAY ?? "sep"} onChange={(e) => change("PAYMENT_DEFAULT_GATEWAY", e.target.value)}><option value="sep">سامان</option><option value="zarinpal">زرین‌پال</option></select></label>
          <label className="integration-wide">آدرس عمومی سرویس پرداخت<input required dir="ltr" type="url" maxLength={500} value={draft.PAYMENT_CALLBACK_BASE_URL ?? ""} onChange={(e) => change("PAYMENT_CALLBACK_BASE_URL", e.target.value)} /><small>آدرس پایهٔ بک‌اند؛ مسیر بازگشت بانکی به‌صورت خودکار افزوده می‌شود.</small></label>
          {gateways.map((gateway) => <section key={gateway.id} className="integration-editor-group"><h3>{gateway.title}</h3><label>وضعیت<select value={draft[gateway.id === "sep" ? "SEP_ENABLED" : "ZARINPAL_ENABLED"] ?? "false"} onChange={(e) => change(gateway.id === "sep" ? "SEP_ENABLED" : "ZARINPAL_ENABLED", e.target.value)}><option value="false">غیرفعال</option><option value="true">فعال</option></select></label>{gateway.fields.map(([key, label]) => <label key={key}>{label}<input type="password" dir="ltr" autoComplete="new-password" maxLength={500} value={draft[key.toUpperCase()] ?? ""} onChange={(e) => change(key.toUpperCase(), e.target.value)} placeholder={data.configured[key] ? "ثبت شده؛ برای تغییر مقدار جدید وارد کنید" : "مقدار جدید را وارد کنید"} /><small>{data.configured[key] ? "خالی گذاشتن این فیلد، مقدار قبلی را حفظ می‌کند." : "هنوز مقداری ثبت نشده است."}</small></label>)}</section>)}
        </div><p className="integration-security"><ShieldCheck size={19} />اطلاعات پذیرنده رمزنگاری‌شده ذخیره می‌شود و مقدار قبلی در پنل نمایش داده نمی‌شود. پیش از تغییر مشخصات پذیرنده، پرداخت‌های در حال انجام را بررسی کنید.</p><button className="button button-primary" type="submit" disabled={saving}>{saving ? "در حال ذخیره…" : "ذخیره و اعمال تنظیمات"}</button></fieldset>
      </form>
      <p className="integration-updated">آخرین دریافت از سرور: <time dateTime={data.checkedAt}>{new Date(data.checkedAt).toLocaleString("fa-IR")}</time></p>
    </>}
  </section>;
}
