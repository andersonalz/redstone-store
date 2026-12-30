import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength } from 'class-validator';
import type {
  InventoryIntegrityIssue,
  InventoryIntegrityReport,
} from '../../orders/inventory-ledger-integrity.service';

export class InventoryIntegrityIssueDto implements InventoryIntegrityIssue {
  @ApiProperty() issueId!: string;
  @ApiProperty() issueType!: InventoryIntegrityIssue['issueType'];
  @ApiProperty() type!: InventoryIntegrityIssue['type'];
  @ApiProperty() entityType!: InventoryIntegrityIssue['entityType'];
  @ApiProperty() entityId!: string;
  @ApiProperty() currentState!: unknown;
  @ApiProperty() expectedState!: unknown;
  @ApiProperty() repairable!: boolean;
  @ApiPropertyOptional() repairAction!: InventoryIntegrityIssue['repairAction'];
  @ApiProperty() riskLevel!: InventoryIntegrityIssue['riskLevel'];
  @ApiPropertyOptional() relatedOrderId?: string;
  @ApiPropertyOptional() relatedProductId?: number;
  @ApiPropertyOptional() productId?: number;
  @ApiPropertyOptional() orderId?: string;
  @ApiPropertyOptional() reservationId?: string;
  @ApiPropertyOptional() reservationLineId?: string;
  @ApiPropertyOptional() movementId?: string;
  @ApiPropertyOptional() expected?: string | number;
  @ApiPropertyOptional() actual?: string | number;
  @ApiPropertyOptional() repaired?: boolean;
}

export class InventoryIntegrityReportDto implements InventoryIntegrityReport {
  @ApiProperty() healthy!: boolean;
  @ApiProperty() checkedAt!: string;
  @ApiProperty({ enum: ['REPEATABLE READ'] }) isolation!: 'REPEATABLE READ';
  @ApiProperty() readOnly!: true;
  @ApiProperty() productsChecked!: number;
  @ApiProperty() ordersChecked!: number;
  @ApiProperty() reservationsChecked!: number;
  @ApiProperty() movementsChecked!: number;
  @ApiProperty({ type: () => [InventoryIntegrityIssueDto] }) issues!: InventoryIntegrityIssueDto[];
  @ApiProperty({ type: () => [InventoryIntegrityIssueDto] }) repairedIssues!: InventoryIntegrityIssueDto[];
}

export class InventoryIntegrityJobDto {
  @ApiProperty() id!: string;
  @ApiProperty({ enum: ['queued', 'running', 'completed', 'failed'] }) status!: string;
  @ApiPropertyOptional() requestedBy!: string | null;
  @ApiPropertyOptional() requestId!: string | null;
  @ApiPropertyOptional() report!: unknown | null;
  @ApiPropertyOptional() errorCode!: string | null;
  @ApiPropertyOptional() errorMessage!: string | null;
  @ApiPropertyOptional() startedAt!: Date | null;
  @ApiPropertyOptional() completedAt!: Date | null;
  @ApiProperty() createdAt!: Date;
  @ApiProperty() updatedAt!: Date;
}

export class ManualReviewDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}
