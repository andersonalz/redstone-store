import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource, IsNull } from 'typeorm';
import { Product, ProductCategory } from '../entities/entities';
import { AuditService } from '../audit/audit.service';
import { CategoryInputDto, CategoryResponseDto } from './category.dto';

@Injectable()
export class CategoryService {
  constructor(private readonly db: DataSource, private readonly audit: AuditService) {}
  async list(admin = false): Promise<CategoryResponseDto[]> {
    const rows = await this.db.getRepository(ProductCategory).createQueryBuilder('category')
      .leftJoin(Product, 'product', 'product.category = category.key AND product.parentProductId IS NULL')
      .select('category.key', 'key').addSelect('category.label', 'label').addSelect('category.sortOrder', 'sortOrder')
      .addSelect('category.updatedAt', 'updatedAt').addSelect('COUNT(product.id)', 'productCount')
      .addSelect('COUNT(product.id) FILTER (WHERE product.published = true)', 'publishedCount')
      .groupBy('category.key').orderBy('category.sortOrder', 'ASC').addOrderBy('category.label', 'ASC').addOrderBy('category.key', 'ASC')
      .getRawMany<{ key: string; label: string; sortOrder: number; productCount: string; publishedCount: string; updatedAt: Date }>();
    return rows.map((row) => ({ key: row.key, label: row.label, sortOrder: row.sortOrder, productCount: Number(admin ? row.productCount : row.publishedCount), ...(admin ? { publishedCount: Number(row.publishedCount) } : {}), updatedAt: row.updatedAt.toISOString() }));
  }
  async save(input: CategoryInputDto, actorId: string, originalKey?: string) {
    const key = input.key.normalize('NFKC').trim().toLowerCase(); const label = input.label.trim();
    if (!key || label.length < 2) throw new BadRequestException('نام و شناسهٔ دسته‌بندی معتبر نیست.');
    return this.db.transaction(async (manager) => {
      await manager.query('SELECT pg_advisory_xact_lock(73812420)');
      const repo = manager.getRepository(ProductCategory);
      const previous = originalKey ? await repo.findOne({ where: { key: originalKey }, lock: { mode: 'pessimistic_write' } }) : null;
      if (originalKey && !previous) throw new NotFoundException('دسته‌بندی پیدا نشد.');
      if (previous && input.expectedUpdatedAt && previous.updatedAt.toISOString() !== input.expectedUpdatedAt) throw new ConflictException('دسته‌بندی تغییر کرده است. اطلاعات را تازه‌سازی کنید.');
      if ((!previous || previous.key !== key) && await repo.existsBy({ key })) throw new ConflictException('این شناسهٔ دسته‌بندی از قبل وجود دارد.');
      const duplicateLabel = await repo.createQueryBuilder('category').where('lower(category.label) = lower(:label)', { label }).andWhere('category.key <> :key', { key: originalKey ?? '' }).getExists();
      if (duplicateLabel) throw new ConflictException('دسته‌بندی دیگری با این نام وجود دارد.');
      const values = { key, label, sortOrder: input.sortOrder ?? 0 };
      if (previous) await repo.update({ key: originalKey! }, values);
      else await repo.insert(values);
      await this.audit.record({ action: previous ? 'category.updated' : 'category.created', entityType: 'inventory', entityId: key, actorUserId: actorId, details: { previousKey: originalKey ?? null, ...values } }, manager);
      const saved = await repo.findOneByOrFail({ key });
      const productCount = await manager.getRepository(Product).countBy({ category: key, parentProductId: IsNull() });
      const publishedCount = await manager.getRepository(Product).countBy({ category: key, published: true, parentProductId: IsNull() });
      return { ...saved, productCount, publishedCount };
    });
  }
  async remove(key: string, actorId: string, replacementKey?: string) {
    return this.db.transaction(async (manager) => {
      await manager.query('SELECT pg_advisory_xact_lock(73812420)');
      const repo = manager.getRepository(ProductCategory);
      const category = await repo.findOne({ where: { key }, lock: { mode: 'pessimistic_write' } });
      if (!category) throw new NotFoundException('دسته‌بندی پیدا نشد.');
      const count = await manager.getRepository(Product).countBy({ category: key });
      if (replacementKey === key) throw new BadRequestException('دسته‌بندی جایگزین باید متفاوت باشد.');
      if (replacementKey) {
        const replacement = await repo.findOne({ where: { key: replacementKey }, lock: { mode: 'pessimistic_write' } });
        if (!replacement) throw new BadRequestException('دسته‌بندی جایگزین پیدا نشد.');
        await manager.getRepository(Product).update({ category: key }, { category: replacement.key, categoryLabel: replacement.label });
      } else if (count) throw new ConflictException('این دسته‌بندی محصول دارد؛ ابتدا دسته‌بندی جایگزین را انتخاب کنید.');
      await repo.delete({ key });
      await this.audit.record({ action: 'category.deleted', entityType: 'inventory', entityId: key, actorUserId: actorId, details: { label: category.label, replacementKey: replacementKey ?? null, movedProducts: count } }, manager);
      return { ok: true, movedProducts: count };
    });
  }
}
