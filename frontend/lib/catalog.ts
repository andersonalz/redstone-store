import { apiClient } from "@/lib/api-client";
import type {
  ProductListResponse,
  ProductResponse,
} from "@/lib/api-contracts";

/** Every storefront surface consumes the generated ProductResponseDto directly. */
export type Product = ProductResponse;

const numberOr = (value: unknown, fallback = 0) =>
  typeof value === "number" && Number.isFinite(value) ? value : fallback;

export function mapProduct(row: ProductResponse): Product {
  return row;
}

export const formatPrice = (price: number) =>
  `${new Intl.NumberFormat("fa-IR").format(Math.max(0, numberOr(price)))} تومان`;

export async function getPublishedProductsClient(): Promise<Product[]> {
  const result = await apiClient<ProductListResponse>("products");
  return result.products.map(mapProduct);
}

/** Sends the stored IDs to NestJS and never reads product snapshots from LocalStorage. */
export async function getProductsForCart(productIds: number[]): Promise<Product[]> {
  const ids = [...new Set(productIds.filter((id) => Number.isSafeInteger(id) && id > 0))];
  if (!ids.length) return [];
  const result = await apiClient<ProductListResponse>(
    `products?ids=${ids.join(",")}`,
    { cache: "no-store" },
  );
  return result.products.map(mapProduct);
}
