import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { PaymentAttemptStatus } from '../../common/enums/payment-attempt-status.enum';
import { OrderPaymentStatus } from '../../common/enums/payment-status.enum';
import { OrderStatus } from '../../common/enums/order-status.enum';
import { CustomerReturnDto } from '../../returns/dto/return-response.dto';

export class LatestPaymentAttemptDto {
  @ApiProperty() attemptNumber!: number;
  @ApiProperty() provider!: string;
  @ApiProperty({ enum: PaymentAttemptStatus }) status!: PaymentAttemptStatus;
  @ApiPropertyOptional({ nullable: true }) referenceNumber!: string | null;
  @ApiPropertyOptional({ nullable: true }) errorCode!: string | null;
  @ApiPropertyOptional({ nullable: true }) errorMessage!: string | null;
  @ApiPropertyOptional({ nullable: true }) failedAt!: string | null;
  @ApiProperty() createdAt!: string;
}
export class OrderListItemDto {
  @ApiProperty({ format: 'uuid' }) orderId!: string;
  @ApiProperty() orderNumber!: string;
  @ApiProperty({ enum: OrderStatus }) status!: OrderStatus;
  @ApiProperty({ enum: OrderPaymentStatus }) paymentStatus!: OrderPaymentStatus;
  @ApiProperty() totalToman!: string;
  @ApiProperty() createdAt!: string;
  @ApiPropertyOptional({ type: () => LatestPaymentAttemptDto, nullable: true })
  latestPayment!: LatestPaymentAttemptDto | null;
}
export class OrderLineDto { @ApiProperty() productId!: number; @ApiProperty() sku!: string; @ApiProperty() title!: string; @ApiProperty() quantity!: number; @ApiProperty() unitPriceToman!: string; @ApiProperty() lineTotalToman!: string; }
export class OrderDetailDto extends OrderListItemDto {
  @ApiProperty() subtotalToman!: string; @ApiProperty() shippingToman!: string; @ApiProperty() discountToman!: string;
  @ApiProperty() recipientName!: string;
  @ApiProperty() phone!: string;
  @ApiProperty() province!: string;
  @ApiProperty() city!: string;
  @ApiProperty() address!: string;
  @ApiProperty() postalCode!: string;
  @ApiProperty() unit!: string;
  @ApiPropertyOptional({ nullable: true }) carrier!: string | null;
  @ApiPropertyOptional({ nullable: true }) trackingCode!: string | null;
  @ApiPropertyOptional({ type: () => CustomerReturnDto, nullable: true })
  returnRequest!: CustomerReturnDto | null;
  @ApiProperty({ type: () => [OrderLineDto] }) items!: OrderLineDto[];
  @ApiProperty() checkoutRequestHash!: string;
}
export class OrderPaymentStatusDto {
  @ApiProperty({ format: 'uuid' }) orderId!: string;
  @ApiProperty() orderNumber!: string;
  @ApiProperty({ enum: OrderStatus }) orderStatus!: OrderStatus;
  @ApiProperty({ enum: OrderPaymentStatus }) paymentStatus!: OrderPaymentStatus;
  @ApiPropertyOptional({ type: () => LatestPaymentAttemptDto, nullable: true })
  latestPayment!: LatestPaymentAttemptDto | null;
}
