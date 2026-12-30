import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
export class AdminListQueryDto {
  @ApiPropertyOptional({ default: 1, minimum: 1, maximum: 100000 })
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100000) page = 1;
  @ApiPropertyOptional({ default: '', maxLength: 100 })
  @IsOptional() @IsString() @MaxLength(100) q = '';
  @ApiPropertyOptional({ default: 'all' })
  @IsOptional() @IsIn(['all','published','draft','low','out','pending_payment','payment_resolution_required','paid','processing','shipped','delivered','canceled','expired','refund_pending','refunded']) status = 'all';
  @ApiPropertyOptional({ default: 'newest' })
  @IsOptional() @IsIn(['newest','oldest','price_asc','price_desc','stock_asc']) sort = 'newest';
}
