import { randomUUID } from 'node:crypto';
import { ConflictException } from '@nestjs/common';
import { EntityManager, In, Repository } from 'typeorm';
import { InventoryMovementType } from '../common/enums/inventory-movement-type.enum';
import { InventoryMovement, Product } from '../entities/entities';
import { ProductResponseDto } from './dto/product-response.dto';

export async function lockColorVariants(repository: Repository<Product>, productId: number) {
  return repository.createQueryBuilder('variant')
    .where('variant.parentProductId = :productId', { productId })
    .orderBy('variant.id', 'ASC')
    .setLock('pessimistic_write')
    .getMany();
}

export async function syncColorVariants(
  manager: EntityManager,
  product: Product,
  variants: Product[],
  actorUserId: string,
  updateStock: boolean,
) {
  const repository = manager.getRepository(Product);
  const movements = manager.getRepository(InventoryMovement);
  const existing = new Map(variants.map((variant) => [variant.colorHex, variant]));
  const activeColors = new Set((product.colors ?? []).map(({ hex }) => hex));

  for (const variant of variants) {
    if (variant.colorHex != null && !activeColors.has(variant.colorHex)) {
      if (variant.reservedStock > 0) {
        throw new ConflictException(`«${variant.title}» رزرو فعال دارد و هنوز قابل حذف نیست.`);
      }
      if (!variant.published) continue;
      variant.published = false;
      await repository.save(variant);
    }
  }
  for (const color of product.colors ?? []) {
    const current = existing.get(color.hex);
    const stockBefore = current?.stock ?? 0;
    const stock = updateStock ? color.stock ?? stockBefore : stockBefore;
    if (stock < (current?.reservedStock ?? 0)) {
      throw new ConflictException(`موجودی رنگ «${color.name}» کمتر از تعداد رزروشده است.`);
    }
    const key = current ? null : randomUUID();
    const variant = current ?? repository.create({
      slug: `color-${key}`,
      sku: `COLOR-${key}`,
      parentProductId: product.id,
      colorHex: color.hex,
      reservedStock: 0,
      colors: [],
    });
    Object.assign(variant, {
      title: `${product.title} – ${color.name}`,
      subtitle: product.subtitle,
      description: product.description,
      category: product.category,
      categoryLabel: product.categoryLabel,
      priceToman: color.priceToman ?? product.priceToman,
      compareAtPriceToman: null,
      rating: product.rating,
      reviews: product.reviews,
      pieces: product.pieces,
      minutes: product.minutes,
      time: product.time,
      age: product.age,
      difficulty: product.difficulty,
      imagePosition: product.imagePosition,
      mechanical: product.mechanical,
      giftSuitable: product.giftSuitable,
      dimensions: product.dimensions,
      images: color.image ? [...new Set([color.image, ...product.images])] : product.images,
      published: product.published,
      stock,
    });
    await repository.save(variant);
    const stockDelta = stock - stockBefore;
    if (stockDelta !== 0) {
      await movements.save(movements.create({
        productId: variant.id,
        orderId: null,
        reservationLineId: null,
        type: InventoryMovementType.ADMIN_ADJUSTMENT,
        quantity: Math.abs(stockDelta),
        stockDelta,
        reservedDelta: 0,
        actorUserId,
        reason: 'admin_product_color_stock',
      }));
    }
  }
}

export function colorEditorVersion(product: Product, variants: Product[]): string {
  return new Date(Math.max(product.updatedAt.getTime(), ...variants.map((variant) => variant.updatedAt.getTime()))).toISOString();
}

export async function productResponses(repository: Repository<Product>, products: Product[], admin = false) {
  const withColors = products.filter((product) => product.colors?.length);
  const parentIds = [...new Set(products.flatMap((product) => product.parentProductId ?? []))];
  const [variants, parents] = await Promise.all([
    withColors.length ? repository.findBy({ parentProductId: In(withColors.map(({ id }) => id)) }) : [],
    parentIds.length ? repository.findBy({ id: In(parentIds) }) : [],
  ]);
  const parentById = new Map(parents.map((product) => [product.id, product]));
  const variantsByParent = new Map<number, Product[]>();
  for (const variant of variants) {
    const siblings = variantsByParent.get(variant.parentProductId!) ?? [];
    siblings.push(variant);
    variantsByParent.set(variant.parentProductId!, siblings);
  }
  return products.map((product) => {
    const response = ProductResponseDto.from(product);
    const parent = product.parentProductId == null ? undefined : parentById.get(product.parentProductId);
    if (parent) response.slug = parent.slug;
    if (!product.colors?.length) return response;

    const siblings = variantsByParent.get(product.id) ?? [];
    const byHex = new Map(siblings.map((variant) => [variant.colorHex, variant]));
    response.colors = product.colors.map((color) => {
      const variant = byHex.get(color.hex);
      return {
        name: color.name,
        hex: color.hex,
        image: color.image,
        stock: variant?.stock ?? 0,
        priceToman: admin ? color.priceToman : variant?.priceToman,
        productId: variant?.id,
        availableStock: variant?.published ? variant.stock - variant.reservedStock : 0,
      };
    });
    if (admin) {
      response.updatedAt = colorEditorVersion(product, siblings);
    } else {
      response.stock = response.colors.reduce((total, color) => total + (color.stock ?? 0), 0);
      response.availableStock = response.colors.reduce((total, color) => total + (color.availableStock ?? 0), 0);
      response.reservedStock = response.stock - response.availableStock;
      const available = response.colors.filter((color) => (color.availableStock ?? 0) > 0);
      const prices = (available.length ? available : response.colors)
        .flatMap((color) => color.priceToman ?? []);
      if (prices.length) response.priceToman = Math.min(...prices);
      response.compareAtPriceToman = null;
    }
    return response;
  });
}
