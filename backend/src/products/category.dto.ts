import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min, MinLength } from 'class-validator';
export class CategoryInputDto {
  @ApiProperty() @Transform(({ value }: { value: unknown }) => typeof value === 'string' ? value.normalize('NFKC').trim().toLowerCase() : value)
  @IsString() @Matches(/^[\p{L}\p{N}]+(?:[-_][\p{L}\p{N}]+)*$/u) @MaxLength(100) key!: string;
  @ApiProperty() @Transform(({ value }: { value: unknown }) => typeof value === 'string' ? value.trim() : value)
  @IsString() @MinLength(2) @MaxLength(120) label!: string;
  @ApiPropertyOptional({ default: 0 }) @IsOptional() @IsInt() @Min(0) @Max(10000) sortOrder = 0;
  @ApiPropertyOptional({ format: 'date-time' }) @IsOptional() @IsString() @MaxLength(50) expectedUpdatedAt?: string;
}
export class CategoryDeleteDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(100) replacementKey?: string;
}
export class CategoryResponseDto {
  @ApiProperty() key!: string;
  @ApiProperty() label!: string;
  @ApiProperty() sortOrder!: number;
  @ApiProperty() productCount!: number;
  @ApiPropertyOptional() publishedCount?: number;
  @ApiProperty({ format: 'date-time' }) updatedAt!: string;
}
