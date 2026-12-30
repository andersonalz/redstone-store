import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ReturnStatus } from '../../common/enums/return-status.enum';

export class CustomerReturnDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() kind!: string;
  @ApiProperty() reason!: string;
  @ApiProperty({ enum: ReturnStatus }) status!: ReturnStatus;
  @ApiPropertyOptional({ type: String, nullable: true }) refundReference!: string | null;
  @ApiPropertyOptional({ type: String, nullable: true }) refundAmountRial!: string | null;
  @ApiPropertyOptional({ type: String, nullable: true, format: 'date-time' }) refundRequestedAt!: string | null;
  @ApiPropertyOptional({ type: String, nullable: true, format: 'date-time' }) refundedAt!: string | null;
  @ApiPropertyOptional({ type: String, nullable: true, format: 'date-time' }) refundFailedAt!: string | null;
  @ApiProperty({ format: 'date-time' }) createdAt!: string;
  @ApiProperty({ format: 'date-time' }) updatedAt!: string;
}

export class AdminReturnDto extends CustomerReturnDto {
  @ApiProperty() orderNumber!: string;
  @ApiProperty() recipientName!: string;
  @ApiPropertyOptional({ type: String, nullable: true }) adminNote!: string | null;
  @ApiPropertyOptional({ type: String, nullable: true }) refundError!: string | null;
  @ApiPropertyOptional({ type: String, nullable: true, format: 'date-time' }) inventoryRestoredAt!: string | null;
  @ApiProperty({ enum: ReturnStatus, isArray: true }) allowedTransitions!: ReturnStatus[];
}

export class AdminReturnListDto {
  @ApiProperty({ type: () => [AdminReturnDto] })
  returns!: AdminReturnDto[];
}
