import type { Product } from "@/lib/catalog";

export type StoredCartLine = {
  productId: number;
  quantity: number;
};

export type CartLineIssue =
  | "removed"
  | "unpublished"
  | "color_required"
  | "out_of_stock"
  | "quantity_exceeds_stock"
  | "price_changed"
  | "sync_error";

export type CartLine = StoredCartLine & {
  product: Product | null;
  issues: CartLineIssue[];
  previousPriceToman?: number;
};

export function hydrateCartLines(
  stored: StoredCartLine[],
  products: Product[],
  previous: CartLine[] = [],
): CartLine[] {
  const productsById = new Map(products.map((product) => [product.id, product]));
  const previousById = new Map(previous.map((line) => [line.productId, line]));

  return stored.map((line) => {
    const product = productsById.get(line.productId) ?? null;
    if (!product) {
      return { ...line, product: null, issues: ["removed"] };
    }

    const issues: CartLineIssue[] = [];
    if (!product.published) issues.push("unpublished");
    else if (product.colors?.length) issues.push("color_required");
    else if (product.availableStock <= 0)
      issues.push("out_of_stock");
    if (
      product.published &&
      !product.colors?.length &&
      product.availableStock > 0 &&
      line.quantity > product.availableStock
    )
      issues.push("quantity_exceeds_stock");

    const previousLine = previousById.get(line.productId);
    const previousPriceToman =
      previousLine?.product &&
      previousLine.product.priceToman !== product.priceToman
        ? previousLine.product.priceToman
        : previousLine?.previousPriceToman;
    if (
      previousPriceToman !== undefined &&
      previousPriceToman !== product.priceToman
    )
      issues.push("price_changed");

    return {
      ...line,
      product,
      issues,
      ...(previousPriceToman !== undefined ? { previousPriceToman } : {}),
    };
  });
}

export function isCartLinePurchasable(line: CartLine): boolean {
  return Boolean(
    line.product &&
      line.product.published &&
      !line.product.colors?.length &&
      line.product.availableStock > 0 &&
      line.quantity <= line.product.availableStock,
  );
}
