import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { OrderStatus } from '../../common/enums/order-status.enum';
import { PaymentAttemptStatus } from '../../common/enums/payment-attempt-status.enum';
import { OrderPaymentStatus } from '../../common/enums/payment-status.enum';

export class AdminMetricsDto {
  @ApiProperty() totalOrders!: number;
  @ApiProperty({ description: 'Gross captured revenue excluding fully refunded orders.' })
  paidRevenueToman!: string;
  @ApiProperty() pendingPaymentOrders!: number;
  @ApiProperty() processingOrders!: number;
  @ApiProperty() shippedOrders!: number;
  @ApiProperty() failedPayments!: number;
  @ApiProperty() openReturns!: number;
  @ApiProperty() lowStockProducts!: number;
}

export class AdminOrderDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() orderNumber!: string;
  @ApiProperty({ enum: OrderStatus }) status!: OrderStatus;
  @ApiProperty({ enum: OrderPaymentStatus }) paymentStatus!: OrderPaymentStatus;
  @ApiProperty() recipientName!: string;
  @ApiProperty() phone!: string;
  @ApiProperty() totalToman!: string;
  @ApiProperty({ format: 'date-time' }) createdAt!: string;
  @ApiPropertyOptional({ type: String, nullable: true }) carrier!: string | null;
  @ApiPropertyOptional({ type: String, nullable: true }) trackingCode!: string | null;
  @ApiPropertyOptional({ type: String, nullable: true, format: 'date-time' }) shippedAt!: string | null;
}

export class AdminProductDto {
  @ApiPropertyOptional({ type: String, nullable: true }) mainImage!: string | null;
  @ApiProperty() id!: number;
  @ApiProperty() sku!: string;
  @ApiProperty() title!: string;
  @ApiProperty() priceToman!: number;
  @ApiProperty() stock!: number;
  @ApiProperty() reservedStock!: number;
  @ApiProperty() availableStock!: number;
  @ApiProperty() published!: boolean;
  @ApiProperty() categoryLabel!: string;
}

export class AdminOverviewDto {
  @ApiProperty({ type: () => AdminMetricsDto }) metrics!: AdminMetricsDto;
  @ApiProperty({ type: () => [AdminOrderDto] }) orders!: AdminOrderDto[];
  @ApiProperty({ type: () => [AdminProductDto] }) products!: AdminProductDto[];
}

export class AdminPaymentAttemptDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() orderNumber!: string;
  @ApiProperty() attemptNumber!: number;
  @ApiProperty() provider!: string;
  @ApiProperty() amountRial!: string;
  @ApiProperty({ enum: PaymentAttemptStatus }) status!: PaymentAttemptStatus;
  @ApiPropertyOptional({ type: String, nullable: true }) referenceNumber!: string | null;
  @ApiPropertyOptional({ type: String, nullable: true }) rrn!: string | null;
  @ApiPropertyOptional({ type: String, nullable: true }) traceNumber!: string | null;
  @ApiPropertyOptional({ type: String, nullable: true }) errorCode!: string | null;
  @ApiPropertyOptional({ type: String, nullable: true }) errorMessage!: string | null;
  @ApiProperty({ format: 'date-time' }) createdAt!: string;
  @ApiPropertyOptional({ type: String, nullable: true, format: 'date-time' }) paidAt!: string | null;
}

export class AdminPaymentListDto {
  @ApiProperty({ type: () => [AdminPaymentAttemptDto] })
  payments!: AdminPaymentAttemptDto[];
}

export class AdminOrderTransitionResultDto {
  @ApiProperty({ example: true }) ok!: true;
  @ApiProperty({ enum: OrderStatus }) oldStatus!: OrderStatus;
  @ApiProperty({ enum: OrderStatus }) newStatus!: OrderStatus;
  @ApiProperty({ format: 'uuid' }) orderId!: string;
  @ApiProperty() orderNumber!: string;
}
