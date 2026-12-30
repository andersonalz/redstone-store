"use client";

import {
  Archive,
  ArrowRight,
  BadgeDollarSign,
  Boxes,
  ChevronDown,
  ChevronUp,
  Eye,
  Image as ImageIcon,
  Link2,
  PackagePlus,
  Save,
  Trash2,
  Wrench,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type InputHTMLAttributes, type TextareaHTMLAttributes } from "react";
import type { ProductColor } from "@/lib/api-contracts";
import {
  archiveAdminProduct,
  getAdminCategories,
  type AdminCategory,
  createAdminProduct,
  updateAdminProduct,
  uploadAdminProductImages,
  type AdminProduct,
  type AdminProductInput,
} from "@/lib/admin-api";

export default function ProductForm({ initialProduct }: { initialProduct?: AdminProduct }) {
  const router = useRouter();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [images, setImages] = useState(initialProduct?.images ?? []);
  const [colors, setColors] = useState(initialProduct?.colors ?? []);
  const [imageUrl, setImageUrl] = useState("");
  const [uploadPercent, setUploadPercent] = useState<number | null>(null);
  const [uploadError, setUploadError] = useState("");
  const [uploadMessage, setUploadMessage] = useState("");
  const editing = Boolean(initialProduct);
  const [categories, setCategories] = useState<AdminCategory[]>([]);
  const [categoryName, setCategoryName] = useState(initialProduct?.categoryLabel ?? "");
  const [categoryReload, setCategoryReload] = useState(0);
  const [categoryError, setCategoryError] = useState("");
  const [loadingCategories, setLoadingCategories] = useState(true);
  useEffect(() => {
    let active = true;
    getAdminCategories().then((items) => {
      if (active) setCategories(items);
    }).catch(() => {
      if (active) setCategoryError("دریافت دسته‌بندی‌ها انجام نشد. صفحه را دوباره بارگذاری کنید.");
    }).finally(() => {
      if (active) setLoadingCategories(false);
    });
    return () => { active = false; };
  }, [categoryReload]);
  const selectedCategory = categories.find((item) => item.label.trim() === categoryName.trim() || item.key === categoryName.trim());
  const categoryKey = selectedCategory?.key ?? (
    categoryName.trim() === initialProduct?.categoryLabel ? initialProduct.category :
    categoryName.trim().normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}_-]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 100)
  );

  const uploadImages = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (files.length === 0) return;

    setUploadPercent(0);
    setUploadError("");
    setUploadMessage("");
    try {
      const uploaded = await uploadAdminProductImages(files, setUploadPercent);
      setImages((current) => {
        return [...new Set([...current, ...uploaded.map((image) => image.url)])];
      });
      setUploadMessage(`${uploaded.length.toLocaleString("fa-IR")} تصویر با موفقیت بارگذاری و به محصول اضافه شد.`);
    } catch (cause) {
      setUploadError(cause instanceof Error ? cause.message : "آپلود تصویر انجام نشد.");
    } finally {
      setUploadPercent(null);
    }
  };

  const addImageUrl = () => {
    const url = imageUrl.trim();
    if (!url) return;
    setImages((current) => current.includes(url) ? current : [...current, url]);
    setImageUrl("");
  };

  const moveImage = (from: number, to: number) => {
    if (to < 0 || to >= images.length) return;
    setImages((current) => {
      const next = [...current];
      const [image] = next.splice(from, 1);
      next.splice(to, 0, image);
      return next;
    });
  };

  const removeImage = (index: number) => {
    const removed = images[index];
    setImages((current) => current.filter((_, currentIndex) => currentIndex !== index));
    setColors((current) => current.map((color) => color.image === removed ? { ...color, image: undefined } : color));
  };

  const changeColor = (index: number, patch: Partial<ProductColor>) => {
    setColors((current) => current.map((color, i) => i === index ? { ...color, ...patch } : color));
  };

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!categoryKey || categoryName.trim().length < 2) { setError("نام دسته‌بندی باید حداقل دو حرف و شناسهٔ معتبر داشته باشد."); return; }
    setSaving(true);
    setError("");
    try {
      const body = {
        ...readProductForm(new FormData(event.currentTarget)),
        colors: colors.map(({ name, hex, priceToman, stock, image }) => ({ name: name.trim(), hex, priceToman, stock, image })),
      };
      if (body.colors.some(({ name }) => !name)) {
        setError("برای هر رنگ یک نام وارد کنید.");
        return;
      }
      if (new Set(body.colors.map(({ hex }) => hex.toLowerCase())).size !== body.colors.length) {
        setError("هر رنگ را فقط یک بار وارد کنید.");
        return;
      }
      if (initialProduct) await updateAdminProduct(initialProduct.id, { ...body, expectedUpdatedAt: initialProduct.updatedAt });
      else await createAdminProduct(body);
      router.push("/admin?tab=products");
      router.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "ذخیره محصول انجام نشد.");
    } finally {
      setSaving(false);
    }
  };

  const archive = async () => {
    if (!initialProduct || !window.confirm("این محصول از فروشگاه مخفی شود؟ تاریخچه سفارش‌ها حذف نمی‌شود.")) return;
    setSaving(true);
    setError("");
    try {
      await archiveAdminProduct(initialProduct.id);
      router.push("/admin?tab=products");
      router.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "آرشیو محصول انجام نشد.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <main className="admin-product-editor-page">
      <div className="site-container admin-product-editor">
        <header className="admin-product-editor-header">
          <div className="admin-product-editor-heading">
            <span className="eyebrow">پنل مدیریت رداستون</span>
            <h1>{editing ? "ویرایش محصول" : "ساخت محصول جدید"}</h1>
            <p>
              مشخصات کاتالوگ، قیمت، موجودی، اطلاعات ساخت و محتوای محصول را در بخش‌های جدا و قابل بررسی ثبت کنید.
            </p>
          </div>
          <Link href="/admin" className="admin-product-back">
            <ArrowRight size={17} />
            بازگشت به محصولات
          </Link>
        </header>

        {error ? <div className="admin-alert admin-product-editor-alert" role="alert">{error}</div> : null}

        <form className="admin-product-editor-form" onSubmit={submit}>
          <EditorSection
            icon={<PackagePlus size={20} />}
            title="شناسه و اطلاعات پایه"
            description="نام و شناسه‌های محصول را طوری وارد کنید که در فروشگاه و آدرس محصول پایدار بمانند."
          >
            <div className="form-grid admin-product-editor-grid">
              <Field className="form-wide" label="عنوان محصول" name="title" required defaultValue={initialProduct?.title} placeholder="مثلاً قطار مکانیکی سه‌بعدی" />
              <Field label="Slug" name="slug" dir="ltr" required defaultValue={initialProduct?.slug} placeholder="mechanical-train" helper="فقط حروف انگلیسی کوچک و خط تیره؛ شناسه آدرس پایدار محصول." />
              <Field label="SKU" name="sku" dir="ltr" required defaultValue={initialProduct?.sku} placeholder="ARV-TRAIN-001" helper="شناسه یکتای انبار و محصول." />
              <div className="form-wide">
                <label>
                  <span>دسته‌بندی</span>
                  <input aria-label="دسته‌بندی" list="product-categories" minLength={2} value={categoryName} onChange={(event) => setCategoryName(event.target.value)} required maxLength={120} placeholder="انتخاب دسته‌بندی یا نوشتن نام جدید" disabled={loadingCategories || Boolean(categoryError)} />
                  <datalist id="product-categories">
                    {categories.map((item) => <option key={item.key} value={item.label} />)}
                  </datalist>
                  <input type="hidden" name="category" value={categoryKey} />
                  <input type="hidden" name="categoryLabel" value={selectedCategory?.label ?? categoryName.trim()} />
                  <small>{loadingCategories ? "در حال دریافت دسته‌بندی‌ها…" : selectedCategory ? "محصول در این دسته‌بندی ثبت می‌شود." : categoryName.trim() ? "این دسته‌بندی جدید همراه با ذخیرهٔ محصول ساخته می‌شود." : "از دسته‌های موجود انتخاب کنید یا نام دسته‌بندی جدید را بنویسید."}</small>
                </label>
                {categoryError ? <small role="alert">{categoryError}</small> : null}<div className="product-category-actions"><Link className="button button-light" href="/admin/categories" target="_blank">ساخت و مدیریت دسته‌بندی‌ها</Link><button className="button button-light" type="button" disabled={loadingCategories} onClick={() => { setCategoryError(""); setLoadingCategories(true); setCategoryReload((value) => value + 1); }}>تازه‌سازی دسته‌ها</button></div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 10 }} aria-label="دسته‌بندی‌های موجود">
                  {categories.map((item) => <button key={item.key} type="button" className="button button-light" aria-pressed={selectedCategory?.key === item.key} onClick={() => setCategoryName(item.label)}>{item.label}</button>)}
                </div>
              </div>
              <Field className="form-wide" label="زیرعنوان" name="subtitle" defaultValue={initialProduct?.subtitle} placeholder="توضیح کوتاهی که زیر عنوان محصول نمایش داده می‌شود" />
            </div>
          </EditorSection>

          <EditorSection
            icon={<BadgeDollarSign size={20} />}
            title="قیمت و موجودی"
            description="قیمت‌ها بر حسب تومان هستند. موجودی رزرو‌شده توسط سفارش‌ها مدیریت می‌شود."
          >
            <div className="form-grid admin-product-editor-grid">
              <Field label="قیمت فروش (تومان)" name="priceToman" type="number" min="0" step="1000" required defaultValue={initialProduct?.priceToman ?? 0} />
              <Field label="قیمت قبل از تخفیف" name="compareAtPriceToman" type="number" min="0" step="1000" defaultValue={initialProduct?.compareAtPriceToman ?? ""} placeholder="اختیاری" />
              <Field label={colors.length > 0 ? "موجودی پایه (بدون رنگ)" : "موجودی کل"} name="stock" type="number" min={String(initialProduct?.reservedStock ?? 0)} required defaultValue={initialProduct?.stock ?? 0} helper={colors.length > 0 ? "فروش رنگ‌ها از موجودی جداگانهٔ هر رنگ کم می‌شود." : initialProduct ? `حداقل قابل ثبت: ${initialProduct.reservedStock.toLocaleString("fa-IR")}` : "موجودی اولیه انبار"} />
              {initialProduct ? (
                <div className="admin-product-readonly-card" aria-label="موجودی رزرو شده">
                  <span><Boxes size={17} /> رزرو شده</span>
                  <strong>{initialProduct.reservedStock.toLocaleString("fa-IR")}</strong>
                  <small>این مقدار از سفارش‌های فعال محاسبه می‌شود و قابل ویرایش مستقیم نیست.</small>
                </div>
              ) : (
                <div className="admin-product-info-card">
                  <Boxes size={18} />
                  <div><strong>رزرو اولیه صفر است</strong><small>پس از ثبت سفارش، سیستم رزرو موجودی را مدیریت می‌کند.</small></div>
                </div>
              )}
              <Field label="امتیاز از ۵" name="rating" type="number" min="0" max="5" step="0.1" defaultValue={initialProduct?.rating ?? 5} />
              <Field label="تعداد نظر" name="reviews" type="number" min="0" defaultValue={initialProduct?.reviews ?? 0} />
            </div>
          </EditorSection>

          <EditorSection
            icon={<Wrench size={20} />}
            title="مشخصات دستگاه و قطعه"
            description="این اطلاعات در کارت محصول و راهنمای انتخاب مشتری استفاده می‌شوند."
          >
            <div className="form-grid admin-product-editor-grid">
              <label>
                <span>رده محصول</span>
                <select name="difficulty" defaultValue={initialProduct?.difficulty ?? "صنعتی"} required>
                  <option value="صنعتی">دستگاه صنعتی</option>
                  <option value="قطعه یدکی">قطعه یدکی</option>
                  <option value="مصرفی">قطعه مصرفی</option>
                </select>
              </label>
              <Field label="تعداد قطعه" name="pieces" type="number" min="0" defaultValue={initialProduct?.pieces ?? 0} />
              <Field label="زمان آماده‌سازی (دقیقه)" name="minutes" type="number" min="0" defaultValue={initialProduct?.minutes ?? 0} />
              <Field label="متن زمان" name="timeLabel" defaultValue={initialProduct?.timeLabel ?? ""} placeholder="۲ تا ۳ ساعت" />
              <Field label="کاربری" name="ageLabel" defaultValue={initialProduct?.ageLabel ?? ""} placeholder="مثلاً برش سنگ گرانیت" />
              <Field label="ابعاد" name="dimensions" dir="ltr" defaultValue={initialProduct?.dimensions ?? ""} placeholder="20 × 12 × 9 cm" />
              <Field label="Badge" name="badge" defaultValue={initialProduct?.badge ?? ""} placeholder="مثلاً پرفروش" />
              <label>
                <span>موقعیت تصویر</span>
                <select name="imagePosition" defaultValue={initialProduct?.imagePosition ?? "top-right"} dir="ltr">
                  <option value="top-right">top-right</option>
                  <option value="top-left">top-left</option>
                  <option value="center">center</option>
                  <option value="bottom-right">bottom-right</option>
                  <option value="bottom-left">bottom-left</option>
                </select>
              </label>
            </div>
          </EditorSection>

          <EditorSection
            icon={<ImageIcon size={20} />}
            title="محتوا و تصاویر"
            description="برای هر تصویر یک مسیر یا URL جداگانه وارد کنید. تصویر اول به‌عنوان تصویر اصلی استفاده می‌شود."
          >
            <div className="form-grid admin-product-editor-grid">
              <TextAreaField className="form-wide" label="توضیحات کامل" name="description" rows={6} defaultValue={initialProduct?.description ?? ""} placeholder="شرح محصول، سازگاری با دستگاه، ویژگی‌ها و نکاتی که مشتری باید بداند…" />
              <label className="form-wide admin-product-image-upload">
                <span>بارگذاری فایل تصویر</span>
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/gif"
                  multiple
                  disabled={uploadPercent !== null || saving}
                  onChange={(event) => void uploadImages(event)}
                />
                <small>JPEG، PNG، WebP یا GIF؛ حداکثر ۵ فایل و هر فایل ۵ مگابایت.</small>
                {uploadPercent !== null ? (
                  <small
                    className="admin-product-image-upload-progress"
                    role="progressbar"
                    aria-label="پیشرفت ارسال تصاویر"
                    aria-valuenow={uploadPercent}
                  >
                    {new Intl.NumberFormat("fa-IR", { style: "percent" }).format(uploadPercent / 100)}
                    {uploadPercent === 100 ? " ارسال شد، در انتظار پاسخ سرور" : " ارسال شد"}
                  </small>
                ) : null}
                {uploadMessage ? <small className="admin-product-image-upload-success" role="status">{uploadMessage}</small> : null}
                {uploadError ? <small className="admin-product-image-upload-error" role="alert">{uploadError}</small> : null}
              </label>
              <div className="form-wide admin-product-images" aria-label="تصاویر محصول">
                <div className="admin-product-images-heading">
                  <div>
                    <span>تصاویر محصول</span>
                    <small>تصویر اول، تصویر اصلی محصول است. با دکمه‌های جابه‌جایی ترتیب نمایش را تعیین کنید.</small>
                  </div>
                  <strong>{images.length.toLocaleString("fa-IR")} تصویر</strong>
                </div>
                <div className="admin-product-image-url">
                  <Link2 size={17} aria-hidden="true" />
                  <input
                    type="url"
                    dir="ltr"
                    value={imageUrl}
                    onChange={(event) => setImageUrl(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        addImageUrl();
                      }
                    }}
                    placeholder="https://example.com/product-image.webp"
                    aria-label="افزودن URL تصویر"
                  />
                  <button type="button" className="button button-light" onClick={addImageUrl}>افزودن URL</button>
                </div>
                {images.length > 0 ? (
                  <ol className="admin-product-image-list">
                    {images.map((image, index) => (
                      <li key={image} className="admin-product-image-card">
                        <input type="hidden" name="images" value={image} />
                        <div className="admin-product-image-preview">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={image} alt={`تصویر ${index + 1} محصول`} />
                          {index === 0 ? <span>تصویر اصلی</span> : <b>{(index + 1).toLocaleString("fa-IR")}</b>}
                        </div>
                        <code dir="ltr">{image}</code>
                        <div className="admin-product-image-actions" aria-label={`مدیریت تصویر ${index + 1}`}>
                          <button type="button" aria-label="انتقال به بالا" disabled={index === 0} onClick={() => moveImage(index, index - 1)}><ChevronUp size={17} /></button>
                          <button type="button" aria-label="انتقال به پایین" disabled={index === images.length - 1} onClick={() => moveImage(index, index + 1)}><ChevronDown size={17} /></button>
                          <button type="button" aria-label="حذف تصویر" className="admin-product-image-remove" onClick={() => removeImage(index)}><Trash2 size={16} /></button>
                        </div>
                      </li>
                    ))}
                  </ol>
                ) : <p className="admin-product-images-empty">هنوز تصویری ثبت نشده است. یک فایل بارگذاری کنید یا URL تصویر را بیفزایید.</p>}
              </div>
              <fieldset className="form-wide admin-product-colors">
                <legend>رنگ‌های موجود</legend>
                {colors.length > 0 && <small>قیمت خالی از قیمت پایهٔ محصول استفاده می‌کند. موجودی رنگ تازه از صفر شروع می‌شود.</small>}
                {colors.map((color, index) => (
                  <div className="admin-product-color-entry" key={index}>
                    <div className="admin-product-color-row">
                      <input
                        type="color"
                        aria-label={`انتخاب رنگ ${index + 1}`}
                        value={color.hex}
                        onChange={(event) => changeColor(index, { hex: event.target.value })}
                      />
                      <input
                        aria-label={`نام رنگ ${index + 1}`}
                        placeholder="نام رنگ، مثلاً گردویی"
                        maxLength={40}
                        required
                        value={color.name}
                        onChange={(event) => changeColor(index, { name: event.target.value })}
                      />
                      <button
                        type="button"
                        className="icon-button"
                        aria-label={`حذف رنگ ${index + 1}`}
                        onClick={() => setColors((current) => current.filter((_, i) => i !== index))}
                      >
                        <Trash2 size={16} />
                      </button>
                    </div>
                    <div className="admin-product-color-values">
                      <label>
                        <span>قیمت (تومان)</span>
                        <input
                          type="number"
                          aria-label={`قیمت رنگ ${color.name.trim() || index + 1} به تومان`}
                          min={0}
                          max={2147483647}
                          step={1}
                          placeholder="اختیاری"
                          value={color.priceToman ?? ""}
                          onChange={(event) => changeColor(index, {
                            priceToman: event.target.value === "" ? undefined : event.target.valueAsNumber,
                          })}
                        />
                      </label>
                      <label>
                        <span>موجودی (عدد)</span>
                        <input
                          type="number"
                          aria-label={`موجودی رنگ ${color.name.trim() || index + 1}`}
                          min={0}
                          max={2147483647}
                          step={1}
                          placeholder="اختیاری"
                          value={color.stock ?? ""}
                          onChange={(event) => changeColor(index, {
                            stock: event.target.value === "" ? undefined : event.target.valueAsNumber,
                          })}
                        />
                      </label>
                    </div>
                    <label>
                      <span>عکس رنگ {color.name.trim() || index + 1}</span>
                      <select
                        disabled={images.length === 0}
                        value={color.image ?? ""}
                        onChange={(event) => changeColor(index, { image: event.target.value || undefined })}
                      >
                        <option value="">عکس اصلی محصول</option>
                        {images.map((image, imageIndex) => (
                          <option key={image} value={image}>تصویر {(imageIndex + 1).toLocaleString("fa-IR")}</option>
                        ))}
                      </select>
                      {images.length === 0 && <small>ابتدا عکس را به تصاویر محصول اضافه کنید.</small>}
                    </label>
                  </div>
                ))}
                <button
                  type="button"
                  className="button button-light"
                  disabled={colors.length >= 12}
                  onClick={() => setColors((current) => [...current, { name: "", hex: "#72533d" }])}
                >
                  افزودن رنگ
                </button>
              </fieldset>
            </div>
          </EditorSection>

          <EditorSection
            icon={<Eye size={20} />}
            title="وضعیت نمایش"
            description="ویژگی‌های قابل انتخاب در فیلترهای فروشگاه و وضعیت انتشار محصول را مشخص کنید."
          >
            <div className="admin-product-toggle-grid">
              <ToggleField
                name="published"
                title="نمایش در فروشگاه"
                description="در صورت غیرفعال بودن، محصول در کاتالوگ عمومی نمایش داده نمی‌شود."
                defaultChecked={initialProduct?.published ?? true}
              />
              <ToggleField
                name="mechanical"
                title="محصول مکانیکی"
                description="برای فیلترها و دسته‌بندی محصولات دارای مکانیزم حرکتی استفاده می‌شود."
                defaultChecked={initialProduct?.mechanical ?? false}
              />
              <ToggleField name="giftSuitable" title="مناسب هدیه" description="با فعال‌کردن این گزینه، محصول در فیلتر مناسب هدیه نمایش داده می‌شود." defaultChecked={initialProduct?.giftSuitable ?? false} />
            </div>
          </EditorSection>

          <div className="admin-product-editor-actions">
            <div className="admin-product-editor-actions-main">
              <button type="submit" className="button button-primary" disabled={saving || loadingCategories || Boolean(categoryError)}>
                <Save size={17} />
                {saving ? "در حال ذخیره…" : editing ? "ذخیره تغییرات" : "ساخت محصول"}
              </button>
              <Link href="/admin" className="button button-light">انصراف</Link>
            </div>
            {editing ? (
              <button type="button" className="admin-product-archive" disabled={saving || !initialProduct?.published} onClick={() => void archive()}>
                <Archive size={17} />
                آرشیو محصول
              </button>
            ) : null}
          </div>
        </form>
      </div>
    </main>
  );
}

function EditorSection({ icon, title, description, children }: { icon: React.ReactNode; title: string; description: string; children: React.ReactNode }) {
  return (
    <section className="checkout-card admin-product-editor-section">
      <header>
        <span>{icon}</span>
        <div>
          <h2>{title}</h2>
          <p>{description}</p>
        </div>
      </header>
      {children}
    </section>
  );
}

type FieldProps = Omit<InputHTMLAttributes<HTMLInputElement>, "name" | "defaultValue"> & {
  label: string;
  name: string;
  defaultValue?: string | number;
  helper?: string;
};

function Field({ label, name, defaultValue, helper, className, ...input }: FieldProps) {
  return (
    <label className={className}>
      <span>{label}</span>
      <input name={name} defaultValue={defaultValue} {...input} />
      {helper ? <small>{helper}</small> : null}
    </label>
  );
}

type TextAreaFieldProps = Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, "name" | "defaultValue"> & {
  label: string;
  name: string;
  defaultValue?: string;
  helper?: string;
};

function TextAreaField({ label, name, defaultValue, helper, className, ...textarea }: TextAreaFieldProps) {
  return (
    <label className={className}>
      <span>{label}</span>
      <textarea name={name} defaultValue={defaultValue} {...textarea} />
      {helper ? <small>{helper}</small> : null}
    </label>
  );
}

function ToggleField({ name, title, description, defaultChecked }: { name: string; title: string; description: string; defaultChecked: boolean }) {
  return (
    <label className="admin-product-toggle">
      <input type="checkbox" name={name} defaultChecked={defaultChecked} />
      <span className="admin-product-toggle-control" aria-hidden="true"><i /></span>
      <span className="admin-product-toggle-copy"><strong>{title}</strong><small>{description}</small></span>
    </label>
  );
}

function readProductForm(values: FormData): AdminProductInput {
  const number = (name: string, fallback = 0) => {
    const raw = String(values.get(name) ?? "").trim();
    return raw === "" ? fallback : Number(raw);
  };
  const nullableNumber = (name: string) => {
    const raw = String(values.get(name) ?? "").trim();
    return raw === "" ? null : Number(raw);
  };
  const text = (name: string) => String(values.get(name) ?? "").trim();
  const nullableText = (name: string) => text(name) || null;
  return {
    title: text("title"),
    slug: text("slug").toLowerCase(),
    sku: text("sku"),
    subtitle: text("subtitle"),
    description: text("description"),
    category: text("category"),
    categoryLabel: text("categoryLabel"),
    priceToman: number("priceToman"),
    compareAtPriceToman: nullableNumber("compareAtPriceToman"),
    stock: number("stock"),
    rating: number("rating", 5),
    reviews: number("reviews"),
    pieces: number("pieces"),
    minutes: number("minutes"),
    timeLabel: text("timeLabel"),
    ageLabel: text("ageLabel"),
    difficulty: text("difficulty"),
    dimensions: text("dimensions"),
    badge: nullableText("badge"),
    imagePosition: text("imagePosition") || "top-right",
    mechanical: values.get("mechanical") === "on",
    giftSuitable: values.get("giftSuitable") === "on",
    published: values.get("published") === "on",
    images: values.getAll("images").map((value) => String(value).trim()).filter(Boolean),
  };
}
