import { PaymentSettingsService } from '../payments/payment-settings.service';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, QueryFailedError, Repository } from 'typeorm';
import { AuditService } from '../audit/audit.service';
import type { RequestTrace } from '../common/logging/request-context';
import { InventoryMovementType } from '../common/enums/inventory-movement-type.enum';
import { InventoryMovement, Order, Product, ProductCategory, SiteSetting } from '../entities/entities';
import { ProductResponseDto } from '../products/dto/product-response.dto';
import { colorEditorVersion, lockColorVariants, productResponses, syncColorVariants } from '../products/product-color-variants';
import {
  CreateProductDto,
  UpdateGatewaySettingsDto,
  UpdateProductDto,
} from './dto/admin.dto';

@Injectable()
export class AdminService {
  constructor(
    @InjectRepository(Order) private readonly orders: Repository<Order>,
    @InjectRepository(SiteSetting)
    private readonly settings: Repository<SiteSetting>,
    private readonly audit: AuditService,
    private readonly config: ConfigService,
    private readonly dataSource: DataSource,
    private readonly paymentSettings: PaymentSettingsService,
  ) {}

  async getCategories(): Promise<Array<{ key: string; label: string }>> {
    const categories = await this.dataSource.getRepository(ProductCategory).find({ order: { sortOrder: 'ASC', label: 'ASC', key: 'ASC' } });
    return categories.map(({ key, label }) => ({ key, label }));
  }

  async getProduct(id: number): Promise<ProductResponseDto> {
    return this.dataSource.transaction('REPEATABLE READ', async (manager) => {
      const repository = manager.getRepository(Product);
      const product = await repository.findOne({ where: { id } });
      if (!product || product.parentProductId != null) throw productNotFound();
      return (await productResponses(repository, [product], true))[0];
    });
  }

  async createProduct(
    input: CreateProductDto,
    actorUserId: string,
    trace: RequestTrace,
  ): Promise<ProductResponseDto> {
    return this.dataSource.transaction(async (manager) => {
      const repository = manager.getRepository(Product);
      const stock = input.stock ?? 0;
      const images = normalizeImages(input.images);
      const product = repository.create({
        slug: input.slug.trim().toLowerCase(),
        sku: input.sku.trim(),
        title: input.title.trim(),
        subtitle: input.subtitle?.trim() ?? '',
        description: input.description?.trim() ?? '',
        category: input.category.trim(),
        categoryLabel: input.categoryLabel.trim(),
        priceToman: input.priceToman,
        compareAtPriceToman: input.compareAtPriceToman ?? null,
        rating: ratingToStorage(input.rating ?? 5),
        reviews: input.reviews ?? 0,
        pieces: input.pieces ?? 0,
        minutes: input.minutes ?? 0,
        time: input.timeLabel?.trim() ?? '',
        age: input.ageLabel?.trim() ?? '',
        difficulty: input.difficulty.trim(),
        badge: nullableText(input.badge),
        imagePosition: input.imagePosition?.trim() || 'top-right',
        mechanical: input.mechanical ?? false,
        giftSuitable: input.giftSuitable ?? false,
        stock,
        reservedStock: 0,
        dimensions: input.dimensions?.trim() ?? '',
        images,
        colors: normalizeColors(input.colors ?? [], images),
        published: input.published ?? true,
      });

      try {
        await repository.save(product);
      } catch (error) {
        throwProductConflict(error);
      }
      if (product.colors.length) {
        await syncColorVariants(manager, product, [], actorUserId, true);
      }

      if (stock > 0) {
        const movements = manager.getRepository(InventoryMovement);
        await movements.save(
          movements.create({
            productId: product.id,
            orderId: null,
            reservationLineId: null,
            type: InventoryMovementType.ADMIN_ADJUSTMENT,
            quantity: stock,
            stockDelta: stock,
            reservedDelta: 0,
            actorUserId,
            reason: 'admin_product_create',
          }),
        );
      }

      await this.audit.record(
        {
          actorUserId,
          action: 'product.created',
          entityType: 'inventory',
          entityId: String(product.id),
          trace,
          details: {
            sku: product.sku,
            slug: product.slug,
            stock,
            priceToman: product.priceToman,
            published: product.published,
          },
        },
        manager,
      );

      return (await productResponses(repository, [await repository.findOneByOrFail({ id: product.id })], true))[0];
    });
  }

  async updateProduct(
    id: number,
    input: UpdateProductDto,
    actorUserId: string,
    trace: RequestTrace,
  ): Promise<ProductResponseDto> {
    rejectUnexpectedNulls(input);
    return this.dataSource.transaction(async (manager) => {
      const repository = manager.getRepository(Product);
      const product = await repository.findOne({
        where: { id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!product || product.parentProductId != null) throw productNotFound();
      const variants = product.colors?.length ? await lockColorVariants(repository, id) : [];
      if (input.expectedUpdatedAt) {
        const expected = new Date(input.expectedUpdatedAt).toISOString();
        const matchesEditor = expected === colorEditorVersion(product, variants);
        const matchesBase = input.colors == null && expected === product.updatedAt.toISOString();
        if (!matchesEditor && !matchesBase) {
          throw new ConflictException('این محصول پس از دریافت اطلاعات تغییر کرده است. صفحه را تازه‌سازی و دوباره ویرایش کنید.');
        }
      }
      const targetStock = input.stock ?? product.stock;
      if (targetStock < product.reservedStock) {
        throw new ConflictException('موجودی کمتر از رزرو شده است.');
      }
      const stockDelta = targetStock - product.stock;

      applyProductPatch(product, input);

      try {
        await repository.save(product);
      } catch (error) {
        throwProductConflict(error);
      }
      if (variants.length || product.colors?.length) {
        const existing = variants.length ? variants : await lockColorVariants(repository, id);
        await syncColorVariants(manager, product, existing, actorUserId, input.colors != null);
      }

      if (stockDelta !== 0) {
        const movements = manager.getRepository(InventoryMovement);
        await movements.save(
          movements.create({
            productId: product.id,
            orderId: null,
            reservationLineId: null,
            type: InventoryMovementType.ADMIN_ADJUSTMENT,
            quantity: Math.abs(stockDelta),
            stockDelta,
            reservedDelta: 0,
            actorUserId,
            reason: 'admin_product_update',
          }),
        );
      }

      await this.audit.record(
        {
          actorUserId,
          action: 'product.updated',
          entityType: 'inventory',
          entityId: String(id),
          trace,
          details: {
            changedFields: Object.keys(input),
            stock: product.stock,
            stockDelta,
            priceToman: product.priceToman,
            published: product.published,
          },
        },
        manager,
      );

      return (await productResponses(repository, [await repository.findOneByOrFail({ id: product.id })], true))[0];
    });
  }

  async archiveProduct(
    id: number,
    actorUserId: string,
    trace: RequestTrace,
  ): Promise<{ ok: true }> {
    await this.dataSource.transaction(async (manager) => {
      const repository = manager.getRepository(Product);
      const product = await repository.findOne({
        where: { id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!product || product.parentProductId != null) throw productNotFound();
      if (product.published) {
        product.published = false;
        await repository.save(product);
        if (product.colors?.length) {
          const variants = await lockColorVariants(repository, id);
          await syncColorVariants(manager, product, variants, actorUserId, false);
        }
      }
      await this.audit.record(
        {
          actorUserId,
          action: 'product.archived',
          entityType: 'inventory',
          entityId: String(id),
          trace,
          details: { sku: product.sku, slug: product.slug },
        },
        manager,
      );
    });
    return { ok: true };
  }

  async updateGatewaySettings(
    input: UpdateGatewaySettingsDto,
  ): Promise<{ ok: true }> {
    await this.settings.save({
      key: 'active_payment_gateway',
      value: input.activeGateway,
    });
    return { ok: true };
  }

  async getIntegrations() {
    const environment = await this.paymentSettings.effective();
    const environmentKeys: Record<string, string> = {
      google_client_id: 'GOOGLE_CLIENT_ID',
      google_client_secret: 'GOOGLE_CLIENT_SECRET',
      kavenegar_api_key: 'KAVENEGAR_API_KEY',
      kavenegar_sender: 'KAVENEGAR_SENDER',
      kavenegar_otp_template: 'KAVENEGAR_OTP_TEMPLATE',
      sep_terminal_id: 'SEP_TERMINAL_ID',
      sep_merchant_id: 'SEP_MERCHANT_ID',
      sep_username: 'SEP_USERNAME',
      sep_password: 'SEP_PASSWORD',
      zarinpal_merchant_id: 'ZARINPAL_MERCHANT_ID',
    };
    return {
      editable: {
        PAYMENT_ENVIRONMENT: environment.PAYMENT_ENVIRONMENT ?? 'sandbox',
        PAYMENT_DEFAULT_GATEWAY: environment.PAYMENT_DEFAULT_GATEWAY ?? 'sep',
        PAYMENT_CALLBACK_BASE_URL: environment.PAYMENT_CALLBACK_BASE_URL ?? '',
        SEP_ENABLED: String(environment.SEP_ENABLED ?? 'false'),
        ZARINPAL_ENABLED: String(environment.ZARINPAL_ENABLED ?? 'false'),
      },
      checkedAt: new Date().toISOString(),
      environment: environment.PAYMENT_ENVIRONMENT ?? 'unknown',
      defaultGateway: environment.PAYMENT_DEFAULT_GATEWAY ?? 'sep',
      enabled: {
        sep: String(environment.SEP_ENABLED).toLowerCase() === 'true',
        zarinpal: String(environment.ZARINPAL_ENABLED).toLowerCase() === 'true',
      },
      callbackConfigured: Boolean(environment.PAYMENT_CALLBACK_BASE_URL?.trim()),
      configured: Object.fromEntries(
        Object.entries(environmentKeys).map(([key, environmentName]) => [
          key,
          Boolean(environment[environmentName]?.trim()),
        ]),
      ),
    };
  }

  async exportOrdersCsv(): Promise<string> {
    const rows = await this.orders.find({
      order: { createdAt: 'DESC' },
      take: 5000,
    });
    return (
      '\uFEFF' +
      ['شماره سفارش', 'وضعیت', 'گیرنده', 'موبایل', 'مبلغ'].join(',') +
      '\n' +
      rows
        .map((order) =>
          [
            order.orderNumber,
            order.status,
            order.recipientName,
            order.phone,
            order.totalToman,
          ]
            .map((value) => { const cell = String(value); return `"${(/^[=+@\-\t\r]/.test(cell) ? "'" + cell : cell).replaceAll('"', '""')}"`; })
            .join(','),
        )
        .join('\n')
    );
  }
}

function rejectUnexpectedNulls(input: UpdateProductDto): void {
  const nullable = new Set(['compareAtPriceToman', 'badge']);
  for (const [key, value] of Object.entries(input)) {
    if (value === null && !nullable.has(key)) {
      throw new BadRequestException({ code: 'PRODUCT_FIELD_NULL', error: `فیلد ${key} نمی‌تواند null باشد.` });
    }
  }
}

function applyProductPatch(product: Product, input: UpdateProductDto): void {
  if (input.slug !== undefined) product.slug = input.slug.trim().toLowerCase();
  if (input.sku !== undefined) product.sku = input.sku.trim();
  if (input.title !== undefined) product.title = input.title.trim();
  if (input.subtitle !== undefined) product.subtitle = input.subtitle.trim();
  if (input.description !== undefined) product.description = input.description.trim();
  if (input.category !== undefined) product.category = input.category.trim();
  if (input.categoryLabel !== undefined) product.categoryLabel = input.categoryLabel.trim();
  if (input.priceToman !== undefined) product.priceToman = input.priceToman;
  if (input.compareAtPriceToman !== undefined) product.compareAtPriceToman = input.compareAtPriceToman;
  if (input.rating !== undefined) product.rating = ratingToStorage(input.rating);
  if (input.reviews !== undefined) product.reviews = input.reviews;
  if (input.pieces !== undefined) product.pieces = input.pieces;
  if (input.minutes !== undefined) product.minutes = input.minutes;
  if (input.timeLabel !== undefined) product.time = input.timeLabel.trim();
  if (input.ageLabel !== undefined) product.age = input.ageLabel.trim();
  if (input.difficulty !== undefined) product.difficulty = input.difficulty.trim();
  if (input.badge !== undefined) product.badge = nullableText(input.badge);
  if (input.imagePosition !== undefined) product.imagePosition = input.imagePosition.trim();
  if (input.giftSuitable !== undefined) product.giftSuitable = input.giftSuitable;
  if (input.mechanical !== undefined) product.mechanical = input.mechanical;
  if (input.stock !== undefined) product.stock = input.stock;
  if (input.dimensions !== undefined) product.dimensions = input.dimensions.trim();
  if (input.images !== undefined) product.images = normalizeImages(input.images);
  if (input.colors != null || input.images !== undefined) {
    product.colors = normalizeColors(input.colors ?? product.colors ?? [], product.images);
  }
  if (input.published !== undefined) product.published = input.published;
}

function ratingToStorage(rating: number): number {
  return Math.round(rating * 10);
}

function normalizeImages(images: string[] | undefined): string[] {
  if (!images) return [];
  return [...new Set(images.map((value) => value.trim()).filter(Boolean))];
}

function normalizeColors(colors: NonNullable<CreateProductDto['colors']>, images: string[]) {
  return colors.map(({ name, hex, priceToman, stock, image }) => {
    const source = image?.trim();
    return {
      name: name.trim(),
      hex: hex.toLowerCase(),
      priceToman: priceToman ?? undefined,
      stock: stock ?? undefined,
      image: source && images.includes(source) ? source : undefined,
    };
  });
}

function nullableText(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const normalized = value.trim();
  return normalized || null;
}

function productNotFound(): NotFoundException {
  return new NotFoundException({ code: 'PRODUCT_NOT_FOUND', error: 'محصول پیدا نشد.' });
}

function throwProductConflict(error: unknown): never {
  if (error instanceof QueryFailedError) {
    const driverError = error.driverError as { code?: string; constraint?: string };
    if (driverError?.code === '23505') {
      const field = driverError.constraint?.includes('slug')
        ? 'slug'
        : driverError.constraint?.includes('sku')
          ? 'SKU'
          : 'شناسه یکتا';
      throw new ConflictException({
        code: 'PRODUCT_UNIQUE_CONFLICT',
        error: `${field} قبلاً برای محصول دیگری استفاده شده است.`,
      });
    }
  }
  throw error;
}
