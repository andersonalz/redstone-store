"use client";

import { Check, MapPin, Pencil, Plus, Save, Trash2, X } from "lucide-react";
import { FormEvent, useCallback, useEffect, useState } from "react";
import type { ChangeEvent } from "react";
import { apiClient } from "@/lib/api-client";
import { iranLocations, iranProvinces } from "./iran-locations";

type Address = { id: string; title: string; recipientName: string; phone: string; province: string; city: string; street: string; alley: string; plaque: string; unit: string; postalCode: string; isDefault: boolean };
type FormState = Omit<Address, "id" | "isDefault"> & { isDefault: boolean };
const emptyForm: FormState = { title: "", recipientName: "", phone: "", province: "", city: "", street: "", alley: "", plaque: "", unit: "", postalCode: "", isDefault: false };

export default function AddressesClient() {
  const [addresses, setAddresses] = useState<Address[]>([]);
  const [form, setForm] = useState<FormState>(emptyForm);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const load = useCallback(async () => { try { setAddresses(await apiClient<Address[]>("account/addresses", { cache: "no-store" })); } catch (caught) { setError(caught instanceof Error ? caught.message : "دریافت آدرس‌ها انجام نشد."); } finally { setLoading(false); } }, []);
  useEffect(() => { apiClient<Address[]>("account/addresses", { cache: "no-store" }).then(setAddresses).catch((caught) => setError(caught instanceof Error ? caught.message : "دریافت آدرس‌ها انجام نشد.")).finally(() => setLoading(false)); }, []);
  const openNew = () => { setEditingId(null); setForm({ ...emptyForm, isDefault: addresses.length === 0 }); setShowForm(true); setError(""); setSuccess(""); };
  const openEdit = (address: Address) => { setEditingId(address.id); setForm({ ...address }); setShowForm(true); setError(""); setSuccess(""); };
  const update = (key: keyof FormState, value: string | boolean) => setForm((current) => ({ ...current, [key]: value }));
  const submit = async (event: FormEvent<HTMLFormElement>) => { event.preventDefault(); setPending(true); setError(""); setSuccess(""); const payload = { title: form.title, recipientName: form.recipientName, phone: form.phone, province: form.province, city: form.city, street: form.street, alley: form.alley, plaque: form.plaque, unit: form.unit, postalCode: form.postalCode, isDefault: form.isDefault }; try { await apiClient(editingId ? `account/addresses/${editingId}` : "account/addresses", { method: editingId ? "PATCH" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) }); await load(); setShowForm(false); setSuccess(editingId ? "آدرس ویرایش شد." : "آدرس جدید ذخیره شد."); } catch (caught) { setError(caught instanceof Error ? caught.message : "ذخیره آدرس انجام نشد."); } finally { setPending(false); } };
  const remove = async (id: string) => { if (!window.confirm("این آدرس حذف شود؟")) return; try { await apiClient(`account/addresses/${id}`, { method: "DELETE" }); await load(); setSuccess("آدرس حذف شد."); } catch (caught) { setError(caught instanceof Error ? caught.message : "حذف آدرس انجام نشد."); } };
  const makeDefault = async (id: string) => { try { await apiClient(`account/addresses/${id}/default`, { method: "POST" }); await load(); setSuccess("آدرس پیش‌فرض تغییر کرد."); } catch (caught) { setError(caught instanceof Error ? caught.message : "تغییر آدرس پیش‌فرض انجام نشد."); } };
  const field = (key: keyof FormState) => (event: ChangeEvent<HTMLInputElement>) => update(key, event.target.value);
  const cities = iranLocations[form.province] ?? [];
  const changeProvince = (event: ChangeEvent<HTMLSelectElement>) => setForm((current) => ({ ...current, province: event.target.value, city: "" }));
  return <div className="wishlist-page addresses-page">
    <div className="addresses-heading"><div><span className="eyebrow">حساب کاربری</span><h1>آدرس‌های من</h1><p>آدرس‌های ارسال خود را ذخیره کنید تا هنگام خرید سریع‌تر انتخاب شوند.</p></div><button className="button button-primary" onClick={openNew}><Plus size={18} />آدرس جدید</button></div>
    {error && <p className="form-error" role="alert">{error}</p>}{success && <p className="admin-ok"><Check size={17} />{success}</p>}
    {showForm && <form className="address-form" onSubmit={submit}><div className="address-form-header"><h2>{editingId ? "ویرایش آدرس" : "افزودن آدرس جدید"}</h2><button type="button" className="icon-button" onClick={() => setShowForm(false)} aria-label="بستن"><X size={20} /></button></div><div className="form-grid">
      <label><span>عنوان آدرس</span><input value={form.title} onChange={field("title")} placeholder="خانه یا محل کار" /></label><label><span>نام گیرنده</span><input required value={form.recipientName} onChange={field("recipientName")} /></label><label><span>شماره تلفن</span><input required pattern="09[0-9]{9}" inputMode="tel" dir="ltr" value={form.phone} onChange={field("phone")} placeholder="09121234567" /></label><label><span>استان</span><select required value={form.province} onChange={changeProvince}><option value="">انتخاب استان</option>{iranProvinces.map((province) => <option key={province} value={province}>{province}</option>)}</select></label><label><span>شهر</span><select required value={form.city} onChange={(event) => update("city", event.target.value)} disabled={!form.province}><option value="">{form.province ? "انتخاب شهر" : "ابتدا استان را انتخاب کنید"}</option>{cities.map((city) => <option key={city} value={city}>{city}</option>)}</select></label><label className="form-wide"><span>خیابان</span><input required value={form.street} onChange={field("street")} /></label><label><span>کوچه</span><input value={form.alley} onChange={field("alley")} /></label><label><span>پلاک</span><input required value={form.plaque} onChange={field("plaque")} /></label><label><span>واحد</span><input value={form.unit} onChange={field("unit")} /></label><label><span>کد پستی</span><input required pattern="[0-9]{10}" inputMode="numeric" dir="ltr" value={form.postalCode} onChange={field("postalCode")} /></label>
    </div><label className="address-default-check"><input type="checkbox" checked={form.isDefault} onChange={(event) => update("isDefault", event.target.checked)} /> این آدرس، آدرس پیش‌فرض من باشد</label><button className="button button-primary" disabled={pending}><Save size={18} />{pending ? "در حال ذخیره…" : "ذخیره آدرس"}</button></form>}
    {loading ? <div className="admin-loading">در حال دریافت آدرس‌ها…</div> : addresses.length === 0 && !showForm ? <div className="wishlist-empty"><span><MapPin size={31} /></span><h2>هنوز آدرسی ذخیره نشده</h2><p>یک آدرس اضافه کنید تا در خریدهای بعدی سریع‌تر ثبت سفارش کنید.</p><button className="button button-primary" onClick={openNew}><Plus size={18} />افزودن اولین آدرس</button></div> : <div className="address-list">{addresses.map((address) => <article className={`address-card${address.isDefault ? " is-default" : ""}`} key={address.id}><header><span><MapPin size={20} /><strong>{address.title}</strong>{address.isDefault && <b>پیش‌فرض</b>}</span><div><button type="button" className="icon-button" onClick={() => openEdit(address)} aria-label="ویرایش آدرس"><Pencil size={17} /></button><button type="button" className="icon-button danger" onClick={() => void remove(address.id)} aria-label="حذف آدرس"><Trash2 size={17} /></button></div></header><p><strong>{address.recipientName}</strong> · <span dir="ltr">{address.phone}</span></p><p>{address.province}، {address.city}، خیابان {address.street}{address.alley ? `، کوچه ${address.alley}` : ""}، پلاک {address.plaque}{address.unit ? `، واحد ${address.unit}` : ""}</p><small>کد پستی: <span dir="ltr">{address.postalCode}</span></small>{!address.isDefault && <button className="text-link" onClick={() => void makeDefault(address.id)}>انتخاب به‌عنوان پیش‌فرض</button>}</article>)}</div>}
  </div>;
}
