import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsInt,
  IsOptional,
  Max,
  Min,
} from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';

const MAX_PRODUCT_IDS = 100;

function parseProductIds(value: unknown): unknown {
  const values = Array.isArray(value) ? value : [value];
  return values
    .flatMap((item) => (typeof item === 'string' ? item.split(',') : [item]))
    .map((item) =>
      typeof item === 'string' && /^\d+$/.test(item)
        ? Number(item)
        : item,
    );
}

export class ProductQueryDto {
  @ApiPropertyOptional({
    type: String,
    example: '1,2,3',
    description:
      'Comma-separated positive product IDs. When provided, unpublished products are included so carts can identify them.',
  })
  @IsOptional()
  @Transform(({ value }) => parseProductIds(value))
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_PRODUCT_IDS)
  @IsInt({ each: true })
  @Min(1, { each: true })
  @Max(Number.MAX_SAFE_INTEGER, { each: true })
  ids?: number[];
}
