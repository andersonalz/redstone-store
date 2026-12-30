import { Transform } from 'class-transformer';
import { ApiProperty } from '@nestjs/swagger';
import { IsIn, IsString, MaxLength, MinLength } from 'class-validator';
import type { FinancialReviewResolution } from '../../../payments/financial-review.service';

export class ResolveFinancialReviewDto {
  @ApiProperty({ enum: ['paid', 'reversed', 'no_charge_confirmed'] })
  @IsIn(['paid', 'reversed', 'no_charge_confirmed'])
  resolution!: FinancialReviewResolution;

  @ApiProperty({ minLength: 3, maxLength: 2_000 })
  @Transform(({ value }: { value: unknown }) => typeof value === 'string' ? value.trim() : value)
  @IsString()
  @MinLength(3)
  @MaxLength(2_000)
  note!: string;
}
