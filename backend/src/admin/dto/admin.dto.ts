import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsDateString,
  IsObject,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Matches,
  MinLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { ProductColorDto } from '../../products/dto/product-color.dto';

export class CreateProductDto {
  @ApiProperty({ example: 'mechanical-train' })
  @IsString()
  @MaxLength(120)
  slug!: string;

  @ApiProperty({ example: 'ARV-TRAIN-001' })
  @IsString()
  @MaxLength(80)
  sku!: string;

  @ApiProperty()
  @IsString()
  @MaxLength(240)
  title!: string;

  @ApiPropertyOptional({ default: '' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  subtitle?: string;

  @ApiPropertyOptional({ default: '' })
  @IsOptional()
  @IsString()
  @MaxLength(12000)
  description?: string;

  @ApiProperty()
  @IsString()
  @MaxLength(100)
  @Matches(/^[\p{L}\p{N}]+(?:[-_][\p{L}\p{N}]+)*$/u)
  category!: string;

  @ApiProperty()
  @IsString()
  @MaxLength(120)
  @MinLength(2)
  categoryLabel!: string;

  @ApiProperty({ minimum: 0 })
  @IsInt()
  @Min(0)
  priceToman!: number;

  @ApiPropertyOptional({ type: Number, nullable: true, minimum: 0 })
  @ValidateIf((_object, value) => value !== undefined && value !== null)
  @IsInt()
  @Min(0)
  compareAtPriceToman?: number | null;

  @ApiPropertyOptional({ minimum: 0, maximum: 5, default: 5 })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 1 })
  @Min(0)
  @Max(5)
  rating?: number;

  @ApiPropertyOptional({ minimum: 0, default: 0 })
  @IsOptional()
  @IsInt()
  @Min(0)
  reviews?: number;

  @ApiPropertyOptional({ minimum: 0, default: 0 })
  @IsOptional()
  @IsInt()
  @Min(0)
  pieces?: number;

  @ApiPropertyOptional({ minimum: 0, default: 0 })
  @IsOptional()
  @IsInt()
  @Min(0)
  minutes?: number;

  @ApiPropertyOptional({ default: '' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  timeLabel?: string;

  @ApiPropertyOptional({ default: '' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  ageLabel?: string;

  @ApiProperty()
  @IsString()
  @MaxLength(100)
  difficulty!: string;

  @ApiPropertyOptional({ type: String, nullable: true })
  @ValidateIf((_object, value) => value !== undefined && value !== null)
  @IsString()
  @MaxLength(120)
  badge?: string | null;

  @ApiPropertyOptional({ default: 'top-right' })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  imagePosition?: string;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  mechanical?: boolean;

  @ApiPropertyOptional({ default: false }) @IsOptional() @IsBoolean()
  giftSuitable?: boolean;

  @ApiPropertyOptional({ minimum: 0, default: 0 })
  @IsOptional()
  @IsInt()
  @Min(0)
  stock?: number;

  @ApiPropertyOptional({ default: '' })
  @IsOptional()
  @IsString()
  @MaxLength(250)
  dimensions?: string;

  @ApiPropertyOptional({ type: [String], default: [] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @ArrayUnique()
  @IsString({ each: true })
  @MaxLength(2048, { each: true })
  images?: string[];

  @ApiPropertyOptional({ type: () => [ProductColorDto], maxItems: 12 })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(12)
  @IsObject({ each: true })
  @ArrayUnique((color: ProductColorDto | null) =>
    typeof color?.hex === 'string' ? color.hex.toLowerCase() : undefined,
  )
  @ValidateNested({ each: true })
  @Type(() => ProductColorDto)
  colors?: ProductColorDto[];

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  published?: boolean;
}

export class UpdateProductDto extends PartialType(CreateProductDto) {
  @ApiPropertyOptional({ format: 'date-time' }) @IsOptional() @IsDateString() expectedUpdatedAt?: string;
}

export class UpdateGatewaySettingsDto {
  @ApiProperty({ enum: ['sep'] })
  @IsIn(['sep'])
  activeGateway!: 'sep';
}

export class EditPaymentConfigurationDto {
  @ApiProperty({ type: Object }) @IsObject() values!: Record<string, string>;
}
