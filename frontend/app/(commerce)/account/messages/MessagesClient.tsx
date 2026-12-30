"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { apiClient } from "@/lib/api-client";
import { messageDate, supportRequest, type MessagePage } from "@/lib/support-messages";
export default function MessagesClient() {
  const [data, setData] = useState<MessagePage | null>(null);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [error, setError] = useState("");
  const generation = useRef(0);
  const load = useCallback(async (signal?: AbortSignal) => {
    const request = ++generation.current;
    setLoading(true); setError("");
    try { const result = await apiClient<MessagePage>(`support/messages?page=${page}`, { cache: "no-store", signal }); if (request === generation.current && !signal?.aborted) setData(result); }
    catch (cause) { if (request === generation.current && !signal?.aborted) setError(cause instanceof Error ? cause.message : "دریافت پیام‌ها انجام نشد."); }
    finally { if (request === generation.current && !signal?.aborted) setLoading(false); }
  }, [page]);
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => { void load(controller.signal); }, 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [load]);
  const show = async (id: string, unread: boolean) => {
    if (busy) return;
    setOpen((current) => current === id ? null : id);
    if (!unread) return;
    setBusy(true); setError("");
    try { await supportRequest(`support/messages/${id}/read`, "PATCH"); await load(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "ثبت خواندن پیام انجام نشد."); }
    finally { setBusy(false); }
  };
  return <section className="support-card account-page"><header><h1>صندوق پیام</h1><p>پیام‌های مدیریت فروشگاه برای شما</p><button className="button button-light" onClick={() => void load()} disabled={loading || busy}>تازه‌سازی</button></header>{error && <p className="admin-alert" role="alert">{error}</p>}{loading && <p role="status">در حال دریافت پیام‌ها…</p>}{data && <>{data.messages.length === 0 && <p className="support-empty">هنوز پیامی دریافت نکرده‌اید.</p>}{data.messages.map((item) => <article key={item.id} className="support-message"><button className="support-message-toggle" aria-expanded={open === item.id} disabled={busy} onClick={() => void show(item.id, !item.readAt)}><strong>{item.subject}</strong><span>{item.readAt ? "خوانده‌شده" : "جدید"}</span><time dateTime={item.createdAt}>{messageDate(item.createdAt)}</time></button>{open === item.id && <p>{item.body}</p>}</article>)}<div className="support-pagination"><button disabled={page === 1 || loading || busy} onClick={() => { setOpen(null); setPage((p) => p - 1); }}>قبلی</button><span>صفحه {page.toLocaleString("fa-IR")}</span><button disabled={!data.hasMore || loading || busy} onClick={() => { setOpen(null); setPage((p) => p + 1); }}>بعدی</button></div></>}</section>;
}
