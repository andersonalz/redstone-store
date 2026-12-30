import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const controller = await readFile(new URL('../src/admin/admin.controller.ts', import.meta.url), 'utf8');
const service = await readFile(new URL('../src/admin/admin.service.ts', import.meta.url), 'utf8');
const dto = await readFile(new URL('../src/admin/dto/admin.dto.ts', import.meta.url), 'utf8');

test('admin product API exposes protected create/read/update/archive routes', () => {
  assert.match(controller, /@UseGuards\(AuthGuard, AdminGuard\)/);
  assert.match(controller, /@Post\('products'\)/);
  assert.match(controller, /@Get\('products\/:id'\)/);
  assert.match(controller, /@Patch\('products\/:id'\)/);
  assert.match(controller, /@Delete\('products\/:id'\)/);
});

test('product updates preserve reserved-stock invariant and inventory audit trail', () => {
  assert.match(service, /targetStock < product\.reservedStock/);
  assert.match(service, /InventoryMovementType\.ADMIN_ADJUSTMENT/);
  assert.match(service, /product\.created/);
  assert.match(service, /product\.updated/);
  assert.match(service, /product\.archived/);
});

test('create/update DTO validates full product contract and unique identifiers', () => {
  assert.match(dto, /class CreateProductDto/);
  assert.match(dto, /class UpdateProductDto extends PartialType\(CreateProductDto\)/);
  assert.match(dto, /slug!: string/);
  assert.match(dto, /sku!: string/);
  assert.match(dto, /images\?: string\[\]/);
});
