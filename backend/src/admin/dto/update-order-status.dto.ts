import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsDateString,
  IsEnum,
  IsString,
  Length,
  ValidateIf,
} from 'class-validator';
import { OrderStatus } from '../../common/enums/order-status.enum';

export class UpdateOrderStatusDto {
  @ApiProperty({ enum: OrderStatus })
  @IsEnum(OrderStatus)
  status!: OrderStatus;

  @ApiPropertyOptional()
  @ValidateIf((dto: UpdateOrderStatusDto) => dto.status === OrderStatus.SHIPPED)
  @IsString()
  @Length(1, 100)
  carrier?: string;

  @ApiPropertyOptional()
  @ValidateIf((dto: UpdateOrderStatusDto) => dto.status === OrderStatus.SHIPPED)
  @IsString()
  @Length(1, 100)
  trackingCode?: string;

  @ApiPropertyOptional({ format: 'date-time' })
  @ValidateIf((dto: UpdateOrderStatusDto) => dto.status === OrderStatus.SHIPPED)
  @IsDateString()
  shippedAt?: string;
}
