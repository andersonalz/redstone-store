import 'reflect-metadata';
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { UpdateProductDto } from '../src/admin/dto/admin.dto';
import { Product } from '../src/entities/entities';
import { ProductQueryDto } from '../src/products/dto/product-query.dto';
import { ProductResponseDto } from '../src/products/dto/product-response.dto';
import { ProductsService } from '../src/products/products.service';

function product(overrides: Partial<Product> = {}): Product {
  return Object.assign(new Product(), {
    id: 1,
    slug: 'clock',
    sku: 'AR-001',
    title: 'ساعت مکانیکی',
    subtitle: 'مدل رومیزی',
    description: 'سازه چوبی مکانیکی',
    category: 'mechanical',
    categoryLabel: 'مکانیکی',
    priceToman: 1_250_000,
    compareAtPriceToman: 1_400_000,
    rating: 48,
    reviews: 12,
    pieces: 186,
    minutes: 150,
    time: '۲ تا ۳ ساعت',
    age: '۱۴ سال به بالا',
    difficulty: 'متوسط',
    mechanical: true,
    badge: 'پرفروش',
    imagePosition: 'top-right',
    dimensions: '20×15×10 cm',
    stock: 9,
    reservedStock: 3,
    published: true,
    images: ['/products/clock-1.webp'],
    updatedAt: new Date('2026-07-31T08:00:00.000Z'),
    ...overrides,
  });
}

test('ProductResponseDto exposes the complete V1 product contract', () => {
  const colors = [
    { name: 'گردویی', hex: '#72533d', priceToman: 280000, stock: 5 },
    { name: 'سفید', hex: '#ffffff', priceToman: 300000, stock: 0 },
    { name: 'خاکستری', hex: '#777777' },
  ];
  const response = ProductResponseDto.from(product({ colors }));
  assert.deepEqual(Object.keys(response), [
    'id',
    'slug',
    'sku',
    'title',
    'subtitle',
    'description',
    'category',
    'categoryLabel',
    'priceToman',
    'compareAtPriceToman',
    'rating',
    'reviews',
    'pieces',
    'minutes',
    'timeLabel',
    'ageLabel',
    'difficulty',
    'mechanical', 'giftSuitable',
    'badge',
    'imagePosition',
    'dimensions',
    'stock',
    'reservedStock',
    'availableStock',
    'published',
    'images',
    'colors',
    'updatedAt',
  ]);
  assert.equal(response.rating, 4.8);
  assert.equal(response.availableStock, 6);
  assert.deepEqual(response.images, ['/products/clock-1.webp']);
  assert.deepEqual(response.colors, colors);
  assert.deepEqual(ProductResponseDto.from(product()).colors, []);
});

test('ProductQueryDto validates positive comma-separated IDs and batch size', async () => {
  const valid = plainToInstance(ProductQueryDto, { ids: '3,1,3' });
  assert.deepEqual(valid.ids, [3, 1, 3]);
  assert.equal((await validate(valid)).length, 0);

  const invalid = plainToInstance(ProductQueryDto, { ids: '1,nope,0' });
  assert.ok((await validate(invalid)).length > 0);

  const tooMany = plainToInstance(ProductQueryDto, {
    ids: Array.from({ length: 101 }, (_, index) => index + 1).join(','),
  });
  assert.ok((await validate(tooMany)).length > 0);
});

test('Product updates accept separate whole-number prices and stock for each color', async () => {
  const color = { name: 'سفید', hex: '#ffffff' };
  for (const values of [{}, { priceToman: 280000, stock: 5 }, { priceToman: 0, stock: 0 }]) {
    const input = plainToInstance(UpdateProductDto, { colors: [{ ...color, ...values }] });
    assert.deepEqual(await validate(input), []);
  }
  for (const values of [{ priceToman: -1 }, { stock: 0.5 }, { stock: '5' }]) {
    const input = plainToInstance(UpdateProductDto, { colors: [{ ...color, ...values }] });
    assert.ok((await validate(input)).length > 0);
  }
});

test('list without IDs returns only published products', async () => {
  const rows = [product(), product({ id: 2, slug: 'draft', published: false })];
  const repository = {
    find: async (options: { where: { published?: boolean } }) =>
      options.where.published
        ? rows.filter((row) => row.published)
        : rows,
  };
  const service = new ProductsService(repository as never);

  const result = await service.list();
  assert.deepEqual(result.map((item) => item.id), [1]);
});

test('list with IDs returns only requested existing products in request order, including unpublished', async () => {
  const rows = [
    product(),
    product({ id: 2, slug: 'inactive', published: false }),
    product({ id: 3, slug: 'other' }),
  ];
  const repository = {
    find: async (options: { where: { id: { _value: number[] } } }) => {
      const ids = options.where.id._value;
      return rows.filter((row) => ids.includes(row.id));
    },
  };
  const service = new ProductsService(repository as never);

  const result = await service.list({ ids: [2, 1, 2, 999] });
  assert.deepEqual(result.map((item) => item.id), [2, 1]);
  assert.equal(result[0].published, false);
});
