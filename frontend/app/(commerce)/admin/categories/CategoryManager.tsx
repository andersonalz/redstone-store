"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { CheckCircle2, FolderTree, Pencil, Plus, RefreshCw, Save, Search, Trash2, TriangleAlert } from "lucide-react";
import { apiClient } from "@/lib/api-client";
import { formatNumber } from "../admin-display";
export type Category = { key: string; label: string; sortOrder: number; productCount: number; publishedCount?: number; updatedAt: string };
type CategoryInput = { key: string; label: string; sortOrder: number; expectedUpdatedAt?: string };
export default function CategoryManager() {
  const [items, setItems] = useState<Category[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [query, setQuery] = useState("");
  const [createVersion, setCreateVersion] = useState(0);
  const lock = useRef(false);
  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true); setError("");
    try { const result = await apiClient<Category[]>("admin/categories", { cache: "no-store", signal }); if (!signal?.aborted) setItems(result); }
    catch (cause) { if (!signal?.aborted) setError(cause instanceof Error ? cause.message : "دریافت دسته‌بندی‌ها انجام نشد."); }
    finally { if (!signal?.aborted) setLoading(false); }
  }, []);
  useEffect(() => { const controller = new AbortController(); const timer = setTimeout(() => { void load(controller.signal); }, 0); return () => { clearTimeout(timer); controller.abort(); }; }, [load]);
  const change = async (path: string, method: string, body: unknown, message: string) => {
    if (lock.current) return false; lock.current = true; setBusy(true); setError(""); setNotice("");
    try { await apiClient(path, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }); setNotice(message); await load(); return true; }
    catch (cause) { setError(cause instanceof Error ? cause.message : "ذخیره انجام نشد."); return false; }
    finally { lock.current = false; setBusy(false); }
  };
  const save = async (input: CategoryInput, original?: string) => {
    const ok = await change(original ? `admin/categories/${encodeURIComponent(original)}` : "admin/categories", original ? "PATCH" : "POST", input, original ? "دسته‌بندی و اطلاعات محصولات مرتبط به‌روز شد." : "دسته‌بندی ساخته شد و در فیلترهای فروشگاه در دسترس است.");
    if (ok && !original) setCreateVersion((value) => value + 1);
    return ok;
  };
  const remove = async (item: Category, replacementKey: string) => {
    const target = items.find((category) => category.key === replacementKey);
    if (!window.confirm(`دسته‌بندی «${item.label}» حذف شود؟${item.productCount ? ` ${formatNumber(item.productCount)} محصول به «${target?.label ?? ""}» منتقل می‌شوند.` : ""} هیچ محصولی حذف نمی‌شود.`)) return;
    await change(`admin/categories/${encodeURIComponent(item.key)}`, "DELETE", replacementKey ? { replacementKey } : {}, "دسته‌بندی حذف شد؛ محصولات مرتبط حفظ شدند.");
  };
  const results = items.filter((item) => `${item.label} ${item.key}`.toLowerCase().includes(query.trim().toLowerCase()));
  return <div className="admin-main management-workspace category-workspace"><header className="admin-topbar"><div><span className="eyebrow">مدیریت کاتالوگ فروشگاه</span><h1>دسته‌بندی محصولات</h1><p>ساخت، ویرایش و مرتب‌سازی دسته‌های فرم محصول و فیلترهای فروشگاه</p></div><div className="management-header-actions"><button className="admin-refresh" disabled={loading || busy} onClick={() => void load()}><RefreshCw size={17} />تازه‌سازی</button><Link className="button button-light" href="/admin?tab=products">محصولات و موجودی</Link></div></header>
    {notice && <p className="support-notice" role="status"><CheckCircle2 size={18} />{notice}</p>}{error && <div className="management-error" role="alert"><TriangleAlert size={20} /><span>{error}</span><button disabled={loading || busy} onClick={() => void load()}>تلاش دوباره</button></div>}
    <section className="management-product category-create"><h2><Plus size={19} />دسته‌بندی جدید</h2><CategoryEditor key={createVersion} disabled={busy || loading} onSave={save} /></section>
    <label className="support-search category-search"><span><Search size={17} />جستجو در دسته‌بندی‌ها</span><input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="نام یا شناسهٔ دسته‌بندی" /></label>
    {loading ? <div className="management-loading" role="status"><RefreshCw size={25} className="is-spinning" />در حال دریافت دسته‌بندی‌ها…</div> : <><div className="management-result"><strong>{formatNumber(results.length)} دسته‌بندی</strong><span>ترتیب کمتر، نمایش زودتر</span></div><div className="management-list">{results.map((item) => <CategoryCard key={`${item.key}-${item.updatedAt}`} item={item} items={items} busy={busy} onSave={save} onRemove={remove} />)}</div>{!error && results.length === 0 && <div className="admin-empty-state"><span className="admin-empty-icon"><FolderTree size={30} /></span><h2>{query ? "دسته‌بندی پیدا نشد" : "اولین دسته‌بندی را بسازید"}</h2><p>{query ? "نام یا شناسهٔ دیگری را جستجو کنید." : "دسته‌بندی‌های ساخته‌شده در فرم محصول و فیلترهای فروشگاه قابل انتخاب هستند."}</p></div>}</>}
  </div>;
}
function CategoryEditor({ item, disabled, onSave }: { item?: Category; disabled: boolean; onSave: (input: CategoryInput, original?: string) => Promise<boolean> }) {
  const [label, setLabel] = useState(item?.label ?? ""); const [key, setKey] = useState(item?.key ?? ""); const [sortOrder, setSortOrder] = useState(String(item?.sortOrder ?? 0));
  return <form className="category-editor" onSubmit={(event) => { event.preventDefault(); void onSave({ key: key.trim(), label: label.trim(), sortOrder: Number(sortOrder), ...(item ? { expectedUpdatedAt: item.updatedAt } : {}) }, item?.key); }}><fieldset disabled={disabled}><div className="category-editor-fields"><label>نام دسته‌بندی<input required minLength={2} maxLength={120} value={label} onChange={(e) => setLabel(e.target.value)} placeholder="مثلاً وسایل نقلیه" /></label><label>شناسهٔ دسته‌بندی<input dir="ltr" required maxLength={100} value={key} onChange={(e) => setKey(e.target.value)} placeholder="vehicles" /><small>حروف، عدد و خط تیره؛ برای آدرس فیلتر استفاده می‌شود.</small></label><label>ترتیب نمایش<input dir="ltr" type="number" required min={0} max={10000} step={1} value={sortOrder} onChange={(e) => setSortOrder(e.target.value)} /></label></div>{item && <p className="category-help">تغییر نام روی محصولات این دسته هم اعمال می‌شود. تغییر شناسه، آدرس فیلتر این دسته را تغییر می‌دهد.</p>}<button className="button button-primary" type="submit" disabled={disabled || label.trim().length < 2 || !key.trim()}><Save size={16} />{item ? "ذخیرهٔ دسته‌بندی" : "ساخت دسته‌بندی"}</button></fieldset></form>;
}
function CategoryCard({ item, items, busy, onSave, onRemove }: { item: Category; items: Category[]; busy: boolean; onSave: (input: CategoryInput, original?: string) => Promise<boolean>; onRemove: (item: Category, replacement: string) => Promise<void> }) {
  const [editing, setEditing] = useState(false); const [replacement, setReplacement] = useState("");
  return <article className="management-product admin-category-card"><header><span className="finance-provider-icon"><FolderTree size={23} /></span><div><h2>{item.label}</h2><p><bdi>{item.key}</bdi> · ترتیب {formatNumber(item.sortOrder)}</p></div><span className="management-badge is-green">{formatNumber(item.productCount)} محصول · {formatNumber(item.publishedCount)} منتشرشده</span></header><footer><button className="button button-light" disabled={busy} onClick={() => setEditing((value) => !value)}><Pencil size={16} />{editing ? "بستن ویرایش" : "ویرایش"}</button><Link className="button button-light" href={`/shop?category=${encodeURIComponent(item.key)}`} target="_blank">مشاهده در فروشگاه</Link></footer>{editing && <CategoryEditor item={item} disabled={busy} onSave={onSave} />}<details className="category-delete"><summary>حذف دسته‌بندی</summary>{item.productCount > 0 && <label>انتقال محصولات به<select aria-label={`دسته‌بندی جایگزین ${item.label}`} disabled={busy} value={replacement} onChange={(e) => setReplacement(e.target.value)}><option value="">یک دسته‌بندی جایگزین انتخاب کنید</option>{items.filter((value) => value.key !== item.key).map((value) => <option key={value.key} value={value.key}>{value.label}</option>)}</select></label>}<p>با حذف دسته‌بندی، هیچ محصولی حذف نمی‌شود.{item.productCount > 0 ? " انتخاب دستهٔ جایگزین برای انتقال محصولات الزامی است." : " این دسته در حال حاضر محصولی ندارد."}</p><button className="button category-remove" disabled={busy || (item.productCount > 0 && !replacement)} onClick={() => void onRemove(item, replacement)}><Trash2 size={16} />{item.productCount ? "انتقال محصولات و حذف دسته" : "حذف دسته‌بندی"}</button></details></article>;
}
