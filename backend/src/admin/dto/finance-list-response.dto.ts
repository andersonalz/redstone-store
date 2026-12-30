import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
export class FinanceActionsDto {
  @ApiProperty() canReconcile!: boolean;
  @ApiProperty() canReverse!: boolean;
  @ApiProperty({ type: [String] }) resolutions!: string[];
}
export class FinanceRowDto {
  @ApiProperty() id!: string;
  @ApiProperty() attemptId!: string;
  @ApiProperty() orderId!: string;
  @ApiProperty() orderNumber!: string;
  @ApiProperty() recipientName!: string;
  @ApiProperty() phone!: string;
  @ApiProperty() attemptNumber!: number;
  @ApiProperty() provider!: string;
  @ApiProperty() amountRial!: string;
  @ApiProperty() status!: string;
  @ApiProperty({ type: String, nullable: true }) referenceNumber!: string | null;
  @ApiProperty({ type: String, nullable: true }) rrn!: string | null;
  @ApiProperty({ type: String, nullable: true }) traceNumber!: string | null;
  @ApiProperty({ type: String, nullable: true }) errorCode!: string | null;
  @ApiProperty({ type: String, nullable: true }) errorMessage!: string | null;
  @ApiProperty({ format: 'date-time' }) createdAt!: string;
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) paidAt!: string | null;
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) nextRetryAt!: string | null;
  @ApiProperty() verifyAttemptCount!: number;
  @ApiProperty() reverseAttemptCount!: number;
  @ApiPropertyOptional({ enum: ['open', 'resolved'] }) reviewStatus?: string;
  @ApiPropertyOptional() reason?: string;
  @ApiPropertyOptional({ type: Object, nullable: true }) details?: unknown;
  @ApiPropertyOptional({ type: String, nullable: true }) resolution?: string | null;
  @ApiPropertyOptional({ type: String, nullable: true }) resolutionNote?: string | null;
  @ApiPropertyOptional({ type: String, nullable: true, format: 'date-time' }) resolvedAt?: string | null;
  @ApiPropertyOptional({ type: String, nullable: true }) resolvedByName?: string | null;
  @ApiProperty({ type: FinanceActionsDto }) actions!: FinanceActionsDto;
}
export class FinancePageDto {
  @ApiProperty({ type: [FinanceRowDto] }) items!: FinanceRowDto[];
  @ApiProperty() total!: number;
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
  @ApiProperty({ type: Object, additionalProperties: { type: 'number' } }) summary!: Record<string, number>;
  @ApiProperty({ format: 'date-time' }) checkedAt!: string;
}
