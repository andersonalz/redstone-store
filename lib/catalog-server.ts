import { apiServer, apiServerResult } from "@/lib/api-server";
import type { ProductListResponse, ProductResponse } from "@/lib/api-contracts";
import { mapProduct, type Product } from "@/lib/catalog";

export async function getPublishedProducts(): Promise<Product[]> {
  const result = await apiServer<ProductListResponse>("products");
  return (result?.products ?? []).map(mapProduct);
}

export async function getPublishedProductsState(): Promise<{
  products: Product[];
  failed: boolean;
}> {
  const result = await apiServerResult<ProductListResponse>("products");
  return result.ok
    ? { products: result.data.products.map(mapProduct), failed: false }
    : { products: [], failed: true };
}

export async function getProductBySlug(slug: string): Promise<Product | null> {
  const row = await apiServer<ProductResponse>(`products/${encodeURIComponent(slug)}`);
  return row ? mapProduct(row) : null;
}

export async function getProductBySlugState(slug: string): Promise<{
  product: Product | null;
  failed: boolean;
}> {
  const result = await apiServerResult<ProductResponse>(
    `products/${encodeURIComponent(slug)}`,
  );
  if (result.ok) return { product: mapProduct(result.data), failed: false };
  return { product: null, failed: result.kind === "unavailable" || result.status !== 404 };
}
