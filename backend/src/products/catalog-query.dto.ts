import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
export class CatalogQueryDto {
  @ApiPropertyOptional({ default: 1 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100000) page = 1;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(100) category = '';
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(100) q = '';
  @ApiPropertyOptional() @IsOptional() @IsIn(['', 'beginner', 'medium', 'advanced']) difficulty = '';
  @ApiPropertyOptional() @IsOptional() @IsIn(['true', 'false']) mechanical = 'false';
  @ApiPropertyOptional() @IsOptional() @IsIn(['true', 'false']) gift = 'false';
  @ApiPropertyOptional() @IsOptional() @IsIn(['recommended', 'popular', 'new', 'price-low', 'price-high']) sort = 'recommended';
}
