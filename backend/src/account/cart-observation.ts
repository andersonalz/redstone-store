import { ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { Body, ConflictException, Controller, Get, Injectable, Put, Query, Req, UseGuards } from '@nestjs/common';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import { DataSource } from 'typeorm';
import { AdminGuard, AuthGuard } from '../auth/guards';
import type { TraceRequest } from '../common/logging/request-context';
class CartItemInput { @ApiProperty() @IsInt() @Min(1) @Max(2147483647) productId!: number; @ApiProperty() @IsInt() @Min(1) @Max(100) quantity!: number; }
export class CartObservationInput {
  @ApiProperty() @IsUUID() userId!: string;
  @ApiProperty({ type: [CartItemInput] }) @IsArray() @ArrayMaxSize(100) @ValidateNested({ each: true }) @Type(() => CartItemInput) items!: CartItemInput[];
}
export class CartListQuery {
  @ApiPropertyOptional({ default: 1 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100000) page = 1;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(100) q = '';
  @ApiPropertyOptional({ default: 0 }) @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(525600) idleMinutes = 0;
}
@Injectable()
export class CartObservationService {
  constructor(private readonly db: DataSource) {}
  async sync(userId: string, input: CartObservationInput) {
    if (userId !== input.userId) throw new ConflictException('هویت صاحب سبد تغییر کرده است.');
    const merged = new Map<number, number>();
    for (const item of input.items) merged.set(item.productId, Math.min(100, (merged.get(item.productId) ?? 0) + item.quantity));
    const items = [...merged].sort(([a],[b]) => a-b).map(([productId,quantity]) => ({productId,quantity}));
    await this.db.query(`INSERT INTO user_carts (user_id,items,source_items) VALUES ($1,$2::jsonb,$2::jsonb)
      ON CONFLICT (user_id) DO UPDATE SET
        episode_id = CASE WHEN user_carts.items = '[]'::jsonb AND EXCLUDED.items <> '[]'::jsonb AND user_carts.source_items <> EXCLUDED.source_items THEN gen_random_uuid() ELSE user_carts.episode_id END,
        items = CASE WHEN user_carts.source_items <> EXCLUDED.source_items THEN EXCLUDED.items ELSE user_carts.items END,
        started_at = CASE WHEN user_carts.items = '[]'::jsonb AND user_carts.source_items <> EXCLUDED.source_items THEN now() ELSE user_carts.started_at END,
        updated_at = CASE WHEN user_carts.source_items <> EXCLUDED.source_items THEN now() ELSE user_carts.updated_at END,
        source_items = EXCLUDED.source_items, last_synced_at = now()`, [userId,JSON.stringify(items)]);
    return { ok: true };
  }
  async list(input: CartListQuery) {
    const parameters = [input.q.trim(), input.idleMinutes];
    const where = `c.items <> '[]'::jsonb AND u.role='customer' AND
      ($1 = '' OR strpos(lower(u.full_name),lower($1))>0 OR strpos(lower(u.email),lower($1))>0 OR strpos(coalesce(u.phone,''),$1)>0)
      AND c.updated_at <= now() - ($2::int * interval '1 minute')`;
    const [summary] = await this.db.query(`SELECT count(*)::int total FROM user_carts c JOIN users u ON u.id=c.user_id WHERE ${where}`, parameters);
    const rows = await this.db.query(`SELECT u.id AS "userId",u.full_name AS "fullName",u.email,u.phone,
      (SELECT d.sent_at FROM cart_reminder_deliveries d WHERE d.user_id=c.user_id AND d.episode_id=c.episode_id) AS "reminderSentAt",
      c.started_at AS "startedAt",c.updated_at AS "updatedAt",c.last_synced_at AS "lastSyncedAt",
      (SELECT jsonb_agg(jsonb_build_object('productId',(line->>'productId')::int,'quantity',(line->>'quantity')::int,
        'title',p.title,'sku',p.sku,'priceToman',p.price_toman,'image',p.images->>0,'published',p.published,'availableStock',greatest(0,p.stock-p.reserved_stock)) ORDER BY (line->>'productId')::int)
       FROM jsonb_array_elements(c.items) line LEFT JOIN products p ON p.id=(line->>'productId')::int) items
      FROM user_carts c JOIN users u ON u.id=c.user_id WHERE ${where}
      ORDER BY c.updated_at ASC,c.user_id LIMIT 20 OFFSET $3`, [...parameters,(input.page-1)*20]);
    return { items: rows, total: summary.total, page: input.page, pageSize: 20, checkedAt: new Date().toISOString() };
  }
}
@ApiTags('Account cart') @Controller('account/cart') @UseGuards(AuthGuard)
export class CartObservationController {
  constructor(private readonly carts: CartObservationService) {}
  @Put() sync(@Req() req: TraceRequest,@Body() input: CartObservationInput) { return this.carts.sync(req.user!.id,input); }
}
@ApiTags('Admin carts') @Controller('admin/carts') @UseGuards(AuthGuard,AdminGuard)
export class AdminCartsController {
  constructor(private readonly carts: CartObservationService) {}
  @Get() list(@Query() input: CartListQuery) { return this.carts.list(input); }
}
