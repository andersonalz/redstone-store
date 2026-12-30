import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Product } from '../../entities/entities';
import { ProductColorDto } from './product-color.dto';

export class ProductColorOptionDto extends ProductColorDto {
  @ApiPropertyOptional() productId?: number;
  @ApiPropertyOptional() availableStock?: number;
}

export class ProductResponseDto {
  @ApiProperty() id!: number;
  @ApiProperty() slug!: string;
  @ApiProperty() sku!: string;
  @ApiProperty() title!: string;
  @ApiProperty() subtitle!: string;
  @ApiProperty() description!: string;
  @ApiProperty() category!: string;
  @ApiProperty() categoryLabel!: string;
  @ApiProperty({ example: 1200000 }) priceToman!: number;
  @ApiPropertyOptional({ type: Number, nullable: true })
  compareAtPriceToman!: number | null;
  @ApiProperty({ example: 4.8 }) rating!: number;
  @ApiProperty() reviews!: number;
  @ApiProperty() pieces!: number;
  @ApiProperty() minutes!: number;
  @ApiProperty() timeLabel!: string;
  @ApiProperty() ageLabel!: string;
  @ApiProperty() difficulty!: string;
  @ApiProperty({ default: false }) giftSuitable!: boolean;
  @ApiProperty() mechanical!: boolean;
  @ApiPropertyOptional({ type: String, nullable: true }) badge!: string | null;
  @ApiProperty() imagePosition!: string;
  @ApiProperty() dimensions!: string;
  @ApiProperty() stock!: number;
  @ApiProperty() reservedStock!: number;
  @ApiProperty() availableStock!: number;
  @ApiProperty() published!: boolean;
  @ApiProperty({ type: [String] }) images!: string[];
  @ApiPropertyOptional({ type: () => [ProductColorOptionDto] }) colors?: ProductColorOptionDto[];
  @ApiProperty({ format: 'date-time' }) updatedAt!: string;

  static from(product: Product): ProductResponseDto {
    return {
      id: product.id,
      slug: product.slug,
      sku: product.sku,
      title: product.title,
      subtitle: product.subtitle,
      description: product.description,
      category: product.category,
      categoryLabel: product.categoryLabel,
      priceToman: Number(product.priceToman),
      compareAtPriceToman:
        product.compareAtPriceToman === null
          ? null
          : Number(product.compareAtPriceToman),
      rating: Number(product.rating) / 10,
      reviews: product.reviews,
      pieces: product.pieces,
      minutes: product.minutes,
      timeLabel: product.time,
      ageLabel: product.age,
      difficulty: product.difficulty,
      mechanical: product.mechanical,
      giftSuitable: product.giftSuitable ?? false,
      badge: product.badge,
      imagePosition: product.imagePosition,
      dimensions: product.dimensions,
      stock: product.stock,
      reservedStock: product.reservedStock,
      availableStock: Math.max(0, product.stock - product.reservedStock),
      published: product.published,
      images: Array.isArray(product.images)
        ? product.images.filter((image): image is string => typeof image === 'string')
        : [],
      colors: product.colors ?? [],
      updatedAt: product.updatedAt.toISOString(),
    };
  }
}

export class ProductListResponseDto {
  @ApiProperty({ type: () => [ProductResponseDto] }) products!: ProductResponseDto[];
}

export class CatalogPageDto extends ProductListResponseDto {
  @ApiProperty() total!: number;
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
}
