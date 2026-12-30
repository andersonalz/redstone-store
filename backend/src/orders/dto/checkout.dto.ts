import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsEmail, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, IsUUID, Length, Matches, Max, Min, ValidateNested } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { OrderStatus } from '../../common/enums/order-status.enum';
import { ShippingMethodSelectionDto } from './shipping-method.dto';

export class CheckoutItemDto {
  @ApiProperty() @IsInt() @Min(1) productId!: number;
  @ApiProperty({ minimum: 1, maximum: 100 }) @IsInt() @Min(1) @Max(100) quantity!: number;
}
export class CheckoutRecipientDto {
  @ApiProperty() @IsString() @IsNotEmpty() @Length(1, 80) firstName!: string;
  @ApiProperty() @IsString() @IsNotEmpty() @Length(1, 80) lastName!: string;
  @ApiProperty({ example: '09121234567' }) @Matches(/^09\d{9}$/) phone!: string;
  @ApiPropertyOptional() @IsOptional() @IsEmail() @Length(1, 254) email?: string;
}
export class CheckoutAddressDto {
  @ApiProperty() @IsString() @IsNotEmpty() @Length(1, 80) province!: string;
  @ApiProperty() @IsString() @IsNotEmpty() @Length(1, 80) city!: string;
  @ApiProperty() @IsString() @IsNotEmpty() @Length(5, 500) address!: string;
  @ApiProperty() @Matches(/^\d{10}$/) postalCode!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 80) unit?: string;
}
export class CheckoutTotalsDto {
  @ApiProperty() subtotalToman!: number;
  @ApiProperty() shippingToman!: number;
  @ApiProperty() discountToman!: number;
  @ApiProperty() totalToman!: number;
}
export class CheckoutQuoteLineDto {
  @ApiProperty() productId!: number;
  @ApiProperty() sku!: string;
  @ApiProperty() title!: string;
  @ApiProperty() quantity!: number;
  @ApiProperty() unitPriceToman!: number;
  @ApiProperty() lineTotalToman!: number;
  @ApiProperty() availableStock!: number;
}
export class CheckoutQuoteCouponDto {
  @ApiProperty() code!: string;
  @ApiProperty() title!: string;
  @ApiProperty() discountToman!: number;
}
export class CheckoutQuoteDto extends CheckoutTotalsDto {
  @ApiProperty({ example: 1 }) canonicalVersion!: number;
  @ApiProperty({ format: 'uuid' }) quoteId!: string;
  @ApiProperty() quoteHash!: string;
  @ApiProperty() catalogUpdatedAt!: string;
  @ApiProperty() expiresAt!: string;
  @ApiProperty({ type: () => [CheckoutQuoteLineDto] }) items!: CheckoutQuoteLineDto[];
  @ApiPropertyOptional({ type: () => CheckoutQuoteCouponDto, nullable: true }) coupon!: CheckoutQuoteCouponDto | null;
  @ApiProperty() amountRial!: string;
}
export class CheckoutQuoteRequestDto extends ShippingMethodSelectionDto {
  @ApiProperty({ type: () => [CheckoutItemDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => CheckoutItemDto)
  items!: CheckoutItemDto[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Length(3, 64)
  couponCode?: string;
}
export class CreateCheckoutDto extends ShippingMethodSelectionDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID('4') acceptedQuoteId!: string;
  @ApiProperty({ minLength: 64, maxLength: 64 }) @Matches(/^[0-9a-f]{64}$/) acceptedQuoteHash!: string;
  @ApiProperty({ type: () => [CheckoutItemDto] }) @IsArray() @ArrayMinSize(1) @ArrayMaxSize(100) @ValidateNested({ each: true }) @Type(() => CheckoutItemDto) items!: CheckoutItemDto[];
  @ApiProperty({ enum: ['sep', 'zarinpal'] }) @IsIn(['sep', 'zarinpal']) paymentProvider!: 'sep' | 'zarinpal';
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(3, 64) couponCode?: string;
  @ApiProperty({ type: () => CheckoutRecipientDto }) @ValidateNested() @Type(() => CheckoutRecipientDto) recipient!: CheckoutRecipientDto;
  @ApiProperty({ type: () => CheckoutAddressDto }) @ValidateNested() @Type(() => CheckoutAddressDto) address!: CheckoutAddressDto;
  @ApiProperty({ format: 'uuid' }) @IsUUID('4') idempotencyKey!: string;
}
export class CheckoutResponseDto {
  @ApiPropertyOptional({ example: 1 }) checkoutCanonicalVersion?: number;
  @ApiProperty({ format: 'uuid' }) orderId!: string;
  @ApiProperty() orderNumber!: string;
  @ApiProperty({ enum: OrderStatus }) status!: OrderStatus;
  @ApiProperty({ type: () => [CheckoutSnapshotLineDto] }) items!: CheckoutSnapshotLineDto[];
  @ApiProperty({ type: () => CheckoutRecipientDto }) recipient!: CheckoutRecipientDto;
  @ApiProperty({ type: () => CheckoutAddressDto }) address!: CheckoutAddressDto;
  @ApiProperty() shippingMethod!: string;
  @ApiPropertyOptional({ type: () => CheckoutSnapshotCouponDto, nullable: true }) coupon!: CheckoutSnapshotCouponDto | null;
  @ApiProperty() subtotalToman!: number;
  @ApiProperty() discountToman!: number;
  @ApiProperty() shippingToman!: number;
  @ApiProperty() totalToman!: number;
  @ApiProperty() amountRial!: string;
  @ApiProperty() reservationExpiresAt!: string;
  @ApiProperty() checkoutRequestHash!: string;
  // Compatibility alias for clients shipped before Task 24.
  @ApiProperty({ type: () => CheckoutTotalsDto }) quote!: CheckoutTotalsDto;
}
export class CheckoutSnapshotLineDto {
  @ApiProperty() productId!: number;
  @ApiProperty() sku!: string;
  @ApiProperty() title!: string;
  @ApiProperty() quantity!: number;
  @ApiProperty() unitPriceToman!: number;
  @ApiProperty() lineTotalToman!: number;
}
export class CheckoutSnapshotCouponDto {
  @ApiProperty() code!: string;
  @ApiProperty() title!: string;
  @ApiProperty() discountToman!: number;
}
export class CancelForRecheckoutResponseDto {
  @ApiProperty({ format: 'uuid' }) orderId!: string;
  @ApiProperty() orderNumber!: string;
  @ApiProperty({ enum: OrderStatus }) status!: OrderStatus;
  @ApiProperty() releasedAt!: string;
}
export class QuoteChangeDto {
  @ApiProperty({ example: 'price_changed' }) type!: string;
  @ApiPropertyOptional() productId?: number;
}
export class ValidateCouponDto {
  @ApiProperty() @IsString() @Matches(/^[A-Za-z0-9_-]{3,64}$/) code!: string;
  @ApiProperty({ minimum: 0 }) @IsInt() @Min(0) subtotalToman!: number;
}
export class CouponValidationResponseDto { @ApiProperty() code!: string; @ApiProperty() title!: string; @ApiProperty() discountToman!: number; }
