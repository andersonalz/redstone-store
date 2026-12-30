import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsUUID } from 'class-validator';
import { PaymentAttemptStatus } from '../../common/enums/payment-attempt-status.enum';

export class PaymentGatewayItemDto {
  @ApiProperty({ enum: ['sep', 'zarinpal'] })
  id!: 'sep' | 'zarinpal';

  @ApiProperty()
  label!: string;

  @ApiProperty()
  enabled!: boolean;

  @ApiProperty({ enum: ['sandbox', 'production'] })
  environment!: 'sandbox' | 'production';
}

export class PaymentGatewayConfigDto {
  @ApiPropertyOptional({ enum: ['sep', 'zarinpal'], nullable: true })
  defaultGateway!: 'sep' | 'zarinpal' | null;

  @ApiProperty({ type: () => [PaymentGatewayItemDto] })
  gateways!: PaymentGatewayItemDto[];
}

export class PaymentOrderParamsDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('4')
  orderId!: string;
}

export class PaymentRedirectDto {
  @ApiProperty({ enum: ['POST', 'GET'] })
  method!: 'POST' | 'GET';

  @ApiProperty()
  url!: string;

  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'string' },
  })
  fields!: Record<string, string>;
}

export class StartPaymentResponseDto {
  @ApiProperty({ format: 'uuid' })
  paymentTransactionId!: string;

  @ApiProperty({ minimum: 1 })
  attemptNumber!: number;

  @ApiProperty({ enum: ['sep', 'zarinpal'] })
  provider!: 'sep' | 'zarinpal';

  @ApiProperty({ type: () => PaymentRedirectDto })
  redirect!: PaymentRedirectDto;
}

export class ResumePaymentResponseDto extends StartPaymentResponseDto {
  @ApiProperty({ enum: ['resumed'] })
  state!: 'resumed';
}

export class PaymentResultDto {
  @ApiProperty()
  orderNumber!: string;

  @ApiProperty({ enum: PaymentAttemptStatus })
  paymentStatus!: PaymentAttemptStatus;

  @ApiPropertyOptional({ nullable: true })
  referenceNumber!: string | null;
}
