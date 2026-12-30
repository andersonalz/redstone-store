import { ApiProperty } from '@nestjs/swagger';
import { IsIn } from 'class-validator';

export const SHIPPING_METHOD_IDS = ['post', 'tipax'] as const;
export type ShippingMethodId = (typeof SHIPPING_METHOD_IDS)[number];

export class ShippingMethodSelectionDto {
  @ApiProperty({ enum: SHIPPING_METHOD_IDS })
  @IsIn(SHIPPING_METHOD_IDS)
  shippingMethod!: ShippingMethodId;
}

export class ShippingMethodOptionDto {
  @ApiProperty({ enum: SHIPPING_METHOD_IDS })
  id!: ShippingMethodId;

  @ApiProperty()
  label!: string;

  @ApiProperty({ minimum: 0 })
  priceToman!: number;

  @ApiProperty()
  enabled!: boolean;

  @ApiProperty({ minimum: 1 })
  estimatedDaysMin!: number;

  @ApiProperty({ minimum: 1 })
  estimatedDaysMax!: number;
}

export class ShippingMethodsResponseDto {
  @ApiProperty({ type: () => [ShippingMethodOptionDto] })
  methods!: ShippingMethodOptionDto[];
}
