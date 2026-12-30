"use client";

import { Inbox, MailPlus, RefreshCw, Send } from "lucide-react";
import AdminSidebar from "../AdminSidebar";
import { useCallback, useEffect, useRef, useState } from "react";
import { apiClient } from "@/lib/api-client";
import { messageDate, supportRequest, type MessagePage, type MessageRecipient } from "@/lib/support-messages";

type Contact = { id: string; name: string; phone: string; subject: string; message: string; status: "new" | "in_progress" | "resolved"; createdAt: string };
type SparePart = { id: string; orderNumber: string; phone: string; productReference: string; sheetNumber: string; partNumber: string; description: string; status: "submitted" | "reviewing" | "fulfilled" | "rejected"; createdAt: string };
type InboxData = { contacts: Contact[]; spareParts: SparePart[]; newsletterCount: number; contactCount: number; sparePartCount: number; hasMore: boolean };
type Tab = "inbox" | "sent" | "compose";
const contactLabels = { new: "جدید", in_progress: "در حال پیگیری", resolved: "بسته‌شده" };
const spareLabels = { submitted: "ثبت‌شده", reviewing: "در حال بررسی", fulfilled: "تأمین شد", rejected: "رد شد" };
const subjects: Record<string, string> = { selection: "راهنمای انتخاب", assembly: "راهنمای ساخت", order: "سفارش", other: "سایر" };


export default function SupportInbox() {
  const [tab, setTab] = useState<Tab>("inbox");
  const [data, setData] = useState<InboxData | null>(null);
  const [sent, setSent] = useState<MessagePage | null>(null);
  const [page, setPage] = useState(1);
  const [inboxPage, setInboxPage] = useState(1);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState("");
  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [query, setQuery] = useState("");
  const [recipients, setRecipients] = useState<MessageRecipient[]>([]);
  const [recipient, setRecipient] = useState<MessageRecipient | null>(null);
  const [searchAttempt, setSearchAttempt] = useState(0);
  const [searching, setSearching] = useState(false);
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const draftId = useRef<string | null>(null);
  const locked = useRef(false);
  const generation = useRef(0);
  const load = useCallback(async (signal?: AbortSignal) => {
    const request = ++generation.current;
    setLoading(true); setError("");
    try {
      if (tab === "compose") return;
      if (tab === "inbox") {
        const inbox = await apiClient<InboxData>(`admin/support?page=${inboxPage}&q=${encodeURIComponent(searchTerm)}&status=${statusFilter}`, { cache: "no-store", signal });
        if (request === generation.current && !signal?.aborted) setData(inbox);
      } else {
        const outgoing = await apiClient<MessagePage>(`admin/support/sent?page=${page}`, { cache: "no-store", signal });
        if (request === generation.current && !signal?.aborted) setSent(outgoing);
      }
    } catch (caught) { if (request === generation.current && !signal?.aborted) setError(caught instanceof Error ? caught.message : "دریافت اطلاعات انجام نشد."); }
    finally { if (request === generation.current && !signal?.aborted) setLoading(false); }
  }, [page, inboxPage, tab, searchTerm, statusFilter]);
  useEffect(() => {
    const timer = setTimeout(() => { setSearchTerm(filter.trim()); setInboxPage(1); }, 350);
    return () => clearTimeout(timer);
  }, [filter]);
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => { void load(controller.signal); }, 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [load]);
  useEffect(() => {
    let active = true;
    if (query.trim().length < 2) return;
    const timer = setTimeout(() => {
      apiClient<MessageRecipient[]>(`admin/support/recipients?q=${encodeURIComponent(query.trim())}`, { cache: "no-store" })
        .then((items) => { if (active) setRecipients(items); })
        .catch((cause) => { if (active) setError(cause instanceof Error ? cause.message : "جستجو ناموفق بود."); })
        .finally(() => { if (active) setSearching(false); });
    }, 350);
    return () => { active = false; clearTimeout(timer); };
  }, [query, searchAttempt]);

  const update = async (kind: "contacts" | "spare-parts", id: string, status: string) => {
    if (locked.current) return;
    locked.current = true; setBusy(true); setError("");
    try { await supportRequest(`admin/support/${kind}/${id}`, "PATCH", { status }); await load(); }
    catch (caught) { setError(caught instanceof Error ? caught.message : "ذخیره وضعیت انجام نشد."); }
    finally { locked.current = false; setBusy(false); }
  };
  const send = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!recipient || !subject.trim() || !body.trim() || locked.current) return;
    locked.current = true; setBusy(true); setError(""); setNotice("");
    draftId.current ??= crypto.randomUUID();
    try {
      await supportRequest("admin/support/messages", "POST", { id: draftId.current, recipientId: recipient.id, subject: subject.trim(), body: body.trim() });
      draftId.current = null; setSubject(""); setBody(""); setRecipient(null); setQuery("");
      setNotice("پیام در صندوق حساب کاربری گیرنده ثبت شد."); setTab("sent"); setPage(1); setSent(null);
    } catch (caught) { setError(caught instanceof Error ? caught.message : "ارسال پیام انجام نشد. می‌توانید دوباره تلاش کنید."); }
    finally { locked.current = false; setBusy(false); }
  };
  const reply = (phone: string, title: string) => { setTab("compose"); setSubject(`پاسخ: ${title}`.slice(0, 160)); setBody(""); setQuery(phone); setSearchAttempt((value) => value + 1); setRecipients([]); setSearching(true); setRecipient(null); draftId.current = null; setNotice("گیرنده را از نتایج جستجو انتخاب کنید. پیام فقط به کاربران دارای حساب ارسال می‌شود."); };
  const contacts = data?.contacts ?? [];
  const spareParts = data?.spareParts ?? [];
  return (
    <div className="admin-layout site-container support-workspace">
      <AdminSidebar />
      <div className="admin-main" aria-busy={loading}>
        <header className="admin-page-header"><div><span className="eyebrow">پشتیبانی فروشگاه</span><h1>پیام‌ها و درخواست‌ها</h1><p>رسیدگی به درخواست‌ها و ارتباط با کاربران</p></div><button className="admin-refresh" onClick={() => void load()} disabled={loading || busy}><RefreshCw size={17} />تازه‌سازی</button></header>

        <div className="support-tabs" role="group" aria-label="بخش‌های پیام‌رسانی">{([{ id: "inbox", label: "دریافتی", icon: Inbox }, { id: "sent", label: "ارسالی", icon: Send }, { id: "compose", label: "پیام جدید", icon: MailPlus }] as const).map(({ id, label, icon: Icon }) => <button key={id} type="button" className={tab === id ? "is-active" : ""} aria-pressed={tab === id} onClick={() => { setTab(id); setError(""); setNotice(""); }} disabled={busy}><Icon size={18} />{label}</button>)}</div>
        {error && <div className="admin-alert" role="alert">{error}</div>}
        {notice && <p className="support-notice" role="status">{notice}</p>}
        {loading && <p role="status">در حال دریافت اطلاعات…</p>}
        {tab === "inbox" && data && <>
          <div className="support-summary"><span>پیام‌های تماس: {(data.contactCount ?? data.contacts.length).toLocaleString("fa-IR")}</span><span>درخواست قطعه: {(data.sparePartCount ?? data.spareParts.length).toLocaleString("fa-IR")}</span><span>اعضای فعال خبرنامه: {data.newsletterCount.toLocaleString("fa-IR")}</span></div>
          <label className="support-search">جستجو در همهٔ پیام‌ها و درخواست‌ها<input type="search" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="نام، شماره تماس، سفارش یا متن پیام" /></label>
          <label className="support-search">وضعیت درخواست‌ها<select value={statusFilter} onChange={(e) => { setStatusFilter(e.target.value); setInboxPage(1); }}><option value="all">همه</option><option value="open">نیازمند رسیدگی</option><option value="closed">بسته‌شده</option></select></label>
          <section className="admin-card support-card"><h2>پیام‌های دریافتی</h2>{contacts.length === 0 ? <p className="support-empty">{filter ? "نتیجه‌ای پیدا نشد." : "هنوز پیامی دریافت نشده است."}</p> : contacts.map((item) => <article className="support-message" key={item.id}><header><div><h3>{subjects[item.subject] ?? item.subject}</h3><span>{item.name} · <bdi>{item.phone}</bdi></span></div><time dateTime={item.createdAt}>{messageDate(item.createdAt)}</time></header><p>{item.message}</p><footer><label>وضعیت<select disabled={busy || loading} value={item.status} onChange={(e) => void update("contacts", item.id, e.target.value)}>{Object.entries(contactLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label><button className="button button-light" disabled={busy || loading} type="button" onClick={() => reply(item.phone, subjects[item.subject] ?? item.subject)}>نوشتن پاسخ</button></footer></article>)}</section>
          <section className="admin-card support-card"><h2>درخواست‌های قطعه</h2>{spareParts.length === 0 ? <p className="support-empty">درخواستی برای نمایش وجود ندارد.</p> : spareParts.map((item) => <article className="support-message" key={item.id}><header><h3>{item.productReference}</h3><time dateTime={item.createdAt}>{messageDate(item.createdAt)}</time></header><p>سفارش: <bdi>{item.orderNumber}</bdi> · تماس: <bdi>{item.phone}</bdi></p><p>صفحه {item.sheetNumber}، قطعه {item.partNumber}</p>{item.description && <p>{item.description}</p>}<footer><label>وضعیت<select disabled={busy || loading} value={item.status} onChange={(e) => void update("spare-parts", item.id, e.target.value)}>{Object.entries(spareLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label><button className="button button-light" disabled={busy} onClick={() => reply(item.phone, item.productReference)}>نوشتن پیام</button></footer></article>)}</section>
          <div className="support-pagination"><button disabled={inboxPage === 1 || loading} onClick={() => setInboxPage((p) => p - 1)}>قبلی</button><span>صفحه {inboxPage.toLocaleString("fa-IR")}</span><button disabled={!data.hasMore || loading} onClick={() => setInboxPage((p) => p + 1)}>بعدی</button></div>
        </>}
        {tab === "sent" && sent && <section className="admin-card support-card"><h2>پیام‌های ارسالی به کاربران</h2><p>پیام‌ها در صندوق حساب کاربری گیرنده قرار می‌گیرند.</p>{sent.messages.length === 0 ? <p className="support-empty">هنوز پیامی ارسال نشده است.</p> : sent.messages.map((item) => <article key={item.id} className="support-message"><header><div><h3>{item.subject}</h3><span>{item.recipientName} · <bdi>{item.recipientEmail}</bdi></span></div><time dateTime={item.createdAt}>{messageDate(item.createdAt)}</time></header><p>{item.body}</p><small className="support-status">{item.readAt ? `خوانده‌شده در ${messageDate(item.readAt)}` : "ثبت‌شده در صندوق کاربر؛ خوانده نشده"}</small></article>)}<div className="support-pagination"><button disabled={page === 1 || loading} onClick={() => setPage((p) => p - 1)}>قبلی</button><span>صفحه {page.toLocaleString("fa-IR")}</span><button disabled={!sent.hasMore || loading} onClick={() => setPage((p) => p + 1)}>بعدی</button></div></section>}
        {tab === "compose" && <section className="admin-card support-card"><h2>ساخت پیام جدید</h2><p>گیرنده را از کاربران ثبت‌نام‌شده انتخاب کنید.</p><form className="support-compose" onSubmit={send}><fieldset disabled={busy}><label>جستجوی گیرنده<input value={query} onChange={(e) => { setQuery(e.target.value); setRecipients([]); setSearching(e.target.value.trim().length >= 2); setRecipient(null); draftId.current = null; }} placeholder="نام، ایمیل یا شماره موبایل؛ حداقل ۲ حرف" maxLength={100} /></label>{searching && <p role="status">در حال جستجو…</p>}{query.trim().length >= 2 && !searching && !recipient && <div className="support-recipients">{recipients.length === 0 ? <p>کاربری پیدا نشد.</p> : recipients.map((item) => <button type="button" key={item.id} onClick={() => { setRecipient(item); draftId.current = null; }}><strong>{item.fullName}</strong><bdi>{item.email}</bdi><bdi>{item.phone}</bdi></button>)}</div>}{recipient && <p className="support-notice">گیرنده: {recipient.fullName} · <bdi>{recipient.email}</bdi></p>}<label>موضوع<input required maxLength={160} value={subject} onChange={(e) => { setSubject(e.target.value); draftId.current = null; }} /></label><label>متن پیام<textarea required rows={8} maxLength={4000} value={body} onChange={(e) => { setBody(e.target.value); draftId.current = null; }} /></label><small>{body.length.toLocaleString("fa-IR")} / ۴٬۰۰۰ کاراکتر</small><button type="submit" className="button button-primary" disabled={busy || !recipient || !subject.trim() || !body.trim()}><Send size={18} />{busy ? "در حال ارسال…" : "ارسال به صندوق کاربر"}</button></fieldset></form></section>}
      </div>
    </div>
  );
}
