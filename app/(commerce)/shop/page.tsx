import { apiServerResult } from "@/lib/api-server";
import type { Metadata } from "next";
import Link from "next/link";
import { ChevronLeft, Home } from "lucide-react";
import { Suspense } from "react";
import CatalogClient from "./CatalogClient";
import type { Product } from "@/lib/catalog";
import ServerDataUnavailable from "../ServerDataUnavailable";

export const metadata: Metadata = {
  title: "همه دستگاه و قطعات برش سنگ",
  description:
    "خرید دستگاه برش سنگ و قطعات یدکی با قیمت و موجودی به‌روز از فروشگاه رداستون.",
  alternates: {
    canonical: "/shop",
  },
};

export const dynamic = "force-dynamic";

export default async function ProductsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const parameters = await searchParams;
  const query = new URLSearchParams();
  for (const key of ["category", "difficulty", "mechanical", "gift", "q", "sort", "page"]) {
    const value = parameters[key];
    if (typeof value === "string" && value) query.set(key, value);
  }
  const [productResult, categoryResult] = await Promise.all([
    apiServerResult<{ products: Product[]; total: number; page: number; pageSize: number }>(`catalog/products?${query}`),
    apiServerResult<{ key: string; label: string; productCount: number }[]>("catalog/categories"),
  ]);
  return (
    <div className="catalog-page">
      <div className="catalog-hero">
        <div className="site-container">
          <nav className="breadcrumbs" aria-label="مسیر صفحه">
            <Link href="/">
              <Home size={14} />
              خانه
            </Link>
            <ChevronLeft size={14} />
            <span>محصولات</span>
          </nav>
          <span className="eyebrow">فروشگاه رداستون</span>
          <h1>خرید دستگاه برش سنگ و قطعات یدکی</h1>
          <p>
            دستگاه‌ها و قطعات یدکی را براساس دسته‌بندی، قیمت و موجودی بررسی کنید.
            برای انتخاب قطعه سازگار از پشتیبانی کمک بگیرید.
          </p>
        </div>
      </div>
      {!productResult.ok || !categoryResult.ok ? (
        <div className="site-container"><ServerDataUnavailable /></div>
      ) : (
        <Suspense fallback={<div className="site-container catalog-loading">در حال بارگذاری محصولات…</div>}>
          <CatalogClient products={productResult.ok ? productResult.data.products : []} total={productResult.ok ? productResult.data.total : 0} page={productResult.ok ? productResult.data.page : 1} pageSize={12} categories={categoryResult.ok ? categoryResult.data : []} />
        </Suspense>
      )}
    </div>
  );
}
