import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsDateString, IsIn, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';
import { PaymentAttemptStatus } from '../../common/enums/payment-attempt-status.enum';
export class FinanceListQueryDto {
  @ApiPropertyOptional({ default: 1 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100000) page = 1;
  @ApiPropertyOptional({ maxLength: 100 }) @IsOptional() @IsString() @MaxLength(100) q = '';
  @ApiPropertyOptional({ default: 'all' }) @IsOptional() @IsIn(['all', 'open', 'resolved', ...Object.values(PaymentAttemptStatus)]) status = 'all';
  @ApiPropertyOptional({ enum: ['all', 'sep', 'zarinpal'] }) @IsOptional() @IsIn(['all', 'sep', 'zarinpal']) provider = 'all';
  @ApiPropertyOptional({ enum: ['newest', 'oldest'] }) @IsOptional() @IsIn(['newest', 'oldest']) sort = 'newest';
  @ApiPropertyOptional({ example: '2026-12-10' }) @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) @IsDateString({ strict: true }) from?: string;
  @ApiPropertyOptional({ example: '2026-12-10' }) @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) @IsDateString({ strict: true }) to?: string;
}
