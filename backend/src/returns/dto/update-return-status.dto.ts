import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsEnum,
  IsOptional,
  IsString,
  Length,
  Matches,
  ValidateIf,
} from 'class-validator';
import { ReturnStatus } from '../../common/enums/return-status.enum';

export class UpdateReturnStatusDto {
  @ApiProperty({ enum: ReturnStatus })
  @IsEnum(ReturnStatus)
  status!: ReturnStatus;

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @IsString()
  @Length(1, 2000)
  adminNote?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @ValidateIf((dto: UpdateReturnStatusDto) => dto.status === ReturnStatus.REFUNDED)
  @IsString()
  @Length(1, 200)
  refundReference?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'Positive integer Rial amount. Defaults to the full order amount.',
  })
  @IsOptional()
  @IsString()
  @Matches(/^[1-9]\d*$/)
  refundAmountRial?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @IsString()
  @Length(1, 2000)
  refundError?: string | null;
}
