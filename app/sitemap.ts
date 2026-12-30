import type { MetadataRoute } from "next";
import { siteConfig } from "@/data/site";

export const dynamic = "force-dynamic";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const siteUrl = siteConfig.url.replace(/\/+$/, "");
  const routes = [
    "",
    "/shop",
    "/products",
    "/products/rs-2000",
    "/system",
    "/features",
    "/specifications",
    "/applications",
    "/support",
    "/contact"
  ];

  const pages = routes.map((route) => ({ url: `${siteUrl}${route}` }));
  try {
    const backend = process.env.BACKEND_URL ?? "http://127.0.0.1:3101";
    const response = await fetch(`${backend}/api/products`, { cache: "no-store", signal: AbortSignal.timeout(5000) });
    if (response.ok) {
      const catalog = await response.json() as { products: { slug: string }[] };
      for (const product of catalog.products) pages.push({ url: `${siteUrl}/shop/${encodeURIComponent(product.slug)}` });
    }
  } catch {
    // Static public pages remain discoverable during a catalog outage.
  }
  return pages;
}
