import { Brackets } from 'typeorm';
import { CatalogQueryDto } from './catalog-query.dto';
import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, IsNull, Repository } from 'typeorm';
import { Product } from '../entities/entities';
import { ProductQueryDto } from './dto/product-query.dto';
import { ProductResponseDto } from './dto/product-response.dto';
import { productResponses } from './product-color-variants';
@Injectable() export class ProductsService {
  constructor(@InjectRepository(Product) private repo: Repository<Product>) {}
  async list(query: ProductQueryDto = {}): Promise<ProductResponseDto[]> {
    const ids = [...new Set(query.ids ?? [])];
    if (!ids.length) {
      return productResponses(this.repo,
        await this.repo.find({
          where: { published: true, parentProductId: IsNull() },
          order: { id: 'ASC' },
        })
      );
    }

    const products = await this.repo.find({ where: { id: In(ids) } });
    const byId = new Map(products.map((product) => [product.id, product]));
    const responses = await productResponses(this.repo, ids
      .map((id) => byId.get(id))
      .filter((product): product is Product => Boolean(product)));
    return responses.map((product) => product.colors?.length ? { ...product, availableStock: 0 } : product);
  }
  async catalog(input: CatalogQueryDto) {
    const query = this.repo.createQueryBuilder('product').where('product.published = true AND product.parentProductId IS NULL');
    if (input.category) query.andWhere('product.category = :category', { category: input.category });
    const levels: Record<string, string> = { beginner: 'مبتدی', medium: 'متوسط', advanced: 'حرفه‌ای' };
    if (input.difficulty) query.andWhere('product.difficulty = :difficulty', { difficulty: levels[input.difficulty] });
    if (input.mechanical === 'true') query.andWhere('product.mechanical = true');
    if (input.gift === 'true') query.andWhere('product.giftSuitable = true');
    const term = input.q.trim();
    if (term) query.andWhere(new Brackets((qb) => qb.where('strpos(lower(product.title), lower(:term)) > 0').orWhere('strpos(lower(product.subtitle), lower(:term)) > 0').orWhere('strpos(lower(product.categoryLabel), lower(:term)) > 0')), { term });
    const sorts = { recommended: ['product.rating', 'DESC'], popular: ['product.reviews', 'DESC'], new: ['product.id', 'DESC'], 'price-low': ['product.priceToman', 'ASC'], 'price-high': ['product.priceToman', 'DESC'] } as const;
    const [field, direction] = sorts[input.sort as keyof typeof sorts];
    const total = await query.getCount();
    const page = Math.min(input.page, Math.max(1, Math.ceil(total / 12)));
    const items = await query.orderBy(field, direction).addOrderBy('product.id', 'DESC').skip((page - 1) * 12).take(12).getMany();
    return { products: await productResponses(this.repo, items), total, page, pageSize: 12 };
  }
  async bySlug(slug: string): Promise<ProductResponseDto> {
    const product = await this.repo.findOne({ where: { slug, published: true, parentProductId: IsNull() } });
    if (!product) throw new NotFoundException({ code: 'NOT_FOUND', error: 'محصول پیدا نشد.' });
    return (await productResponses(this.repo, [product]))[0];
  }
}
