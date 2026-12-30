"use client";

import {
  Check,
  ChevronDown,
  Filter,
  RotateCcw,
  Search,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { usePathname, useSearchParams, useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { ProductCard } from "../components";
import type { Product } from "@/lib/catalog";

export default function CatalogClient({ products, categories, total, page, pageSize }: { products: Product[]; total: number; page: number; pageSize: number; categories: { key: string; label: string; productCount: number }[] }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const params = useSearchParams();
  const pathname = usePathname();
  const [mobileFilters, setMobileFilters] = useState(false);

  const selectedDifficulty = params.get("difficulty") ?? "";
  const selectedCategory = params.get("category") ?? "";
  const mechanicalOnly = params.get("mechanical") === "true";
  const giftOnly = params.get("gift") === "true";
  const sort = params.get("sort") ?? "recommended";
  const query = params.get("q") ?? "";

  const updateParam = (key: string, value: string) => {
    const next = new URLSearchParams(params.toString());
    if (key !== "page") next.delete("page");
    if (value) next.set(key, value);
    else next.delete(key);
    startTransition(() => router.push(`${pathname}?${next.toString()}`, { scroll: false }));
  };

  const clearAll = () => startTransition(() => router.push(pathname, { scroll: false }));

  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const activeFilterCount = [
    selectedDifficulty,
    selectedCategory,
    mechanicalOnly,
    giftOnly,
  ].filter(Boolean).length;

  return (
    <section className="site-container catalog-layout">
      <aside
        className={`catalog-filters ${mobileFilters ? "is-open" : ""}`}
        aria-label="فیلتر محصولات"
      >
        <div className="filter-head">
          <div>
            <SlidersHorizontal size={18} />
            <strong>فیلتر محصولات</strong>
          </div>
          <button type="button" className="mobile-filter-close" onClick={() => setMobileFilters(false)}>
            <X size={20} />
            <span className="sr-only">بستن فیلتر</span>
          </button>
        </div>

        <div className="filter-group">
          <strong>دسته‌بندی</strong>
          {categories.map(({ key: value, label, productCount }) => (
            <button
              key={value}
              type="button"
              aria-pressed={selectedCategory === value}
              className={`filter-option ${selectedCategory === value ? "is-selected" : ""}`}
              onClick={() =>
                updateParam(
                  "category",
                  selectedCategory === value ? "" : value,
                )
              }
            >
              <span className="fake-check">
                {selectedCategory === value && <Check size={13} />}
              </span>
              <span>
                <b>{label}</b><small>{productCount.toLocaleString("fa-IR")} محصول</small>
              </span>
            </button>
          ))}
        </div>

        {activeFilterCount > 0 && (
          <button className="clear-filters" type="button" onClick={clearAll}>
            <RotateCcw size={15} />
            پاک کردن همه فیلترها
          </button>
        )}
        <button
          className="button button-primary mobile-apply-filter"
          type="button"
          onClick={() => setMobileFilters(false)}
        >
          نمایش {total.toLocaleString("fa-IR")} محصول
        </button>
      </aside>

      <div className="catalog-results" aria-busy={pending}>
        {pending && <p className="catalog-loading" role="status">در حال به‌روزرسانی محصولات…</p>}
        <div className="catalog-toolbar">
          <div className="catalog-count">
            <strong>{total.toLocaleString("fa-IR")} محصول</strong>
            <span>در فروشگاه</span>
          </div>
          <div className="catalog-tools">
            <button
              className="filter-mobile-trigger"
              type="button"
              onClick={() => setMobileFilters(true)}
            >
              <Filter size={18} />
              فیلتر
              {activeFilterCount > 0 && (
                <b>{activeFilterCount.toLocaleString("fa-IR")}</b>
              )}
            </button>
            <label className="sort-select">
              <span>مرتب‌سازی:</span>
              <select
                aria-label="مرتب‌سازی محصولات"
                value={sort}
                onChange={(event) => updateParam("sort", event.target.value)}
              >
                <option value="recommended">پیشنهاد رداستون</option>
                <option value="popular">محبوب‌ترین</option>
                <option value="new">تازه‌ترین</option>
                <option value="price-low">کمترین قیمت</option>
                <option value="price-high">بیشترین قیمت</option>
              </select>
              <ChevronDown size={15} />
            </label>
          </div>
        </div>

        {query && (
          <div className="search-result-note">
            <Search size={17} />
            نتیجه جست‌وجو برای «{query}»
            <button type="button" onClick={() => updateParam("q", "")}>
              پاک کردن
            </button>
          </div>
        )}

        {total ? (
          <>
            <div className="catalog-product-grid">
              {products.map((product) => (
                <ProductCard product={product} key={product.id} />
              ))}
            </div>
            {totalPages > 1 && <nav className="pagination" aria-label="صفحه‌بندی محصولات"><button type="button" disabled={page === 1} onClick={() => updateParam("page", String(page - 1))}>قبلی</button><span className="is-current">{page.toLocaleString("fa-IR")} از {totalPages.toLocaleString("fa-IR")}</span><button type="button" disabled={page === totalPages} onClick={() => updateParam("page", String(page + 1))}>بعدی</button></nav>}
          </>
        ) : (
          <div className="catalog-empty">
            <span>
              <Search size={27} />
            </span>
            <h2>محصولی با این فیلترها یافت نشد</h2>
            <p>یکی از فیلترها را بردار یا همه محصول‌ها را دوباره ببین.</p>
            <button className="button button-primary" onClick={clearAll}>
              نمایش همه محصولات
            </button>
          </div>
        )}

        <div className="catalog-seo-copy">
          <h2>انتخاب دستگاه و قطعه سازگار با نیاز کارگاه</h2>
          <p>
            محصول‌های رداستون از صفحات چوب چندلایه برش‌خورده ساخته می‌شوند و با
            اتصالات دقیق، بدون نیاز به ابزار خاص کنار هم قرار می‌گیرند. برای
            انتخاب بهتر، زمان آماده‌سازی، تعداد قطعات و سطح هر محصول را پیش از خرید
            مقایسه کن.
          </p>
        </div>
      </div>
      <div
        className={`mobile-filter-backdrop ${mobileFilters ? "is-open" : ""}`}
        onClick={() => setMobileFilters(false)}
      />
    </section>
  );
}
