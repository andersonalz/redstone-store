import { ApiProperty } from '@nestjs/swagger';
import { IsOptional, IsString, Length, Matches } from 'class-validator';
import { OrderListItemDto } from '../../orders/dto/order-response.dto';
export class AccountOverviewDto { @ApiProperty() fullName!: string; @ApiProperty() email!: string; @ApiProperty({ nullable: true }) phone!: string | null; @ApiProperty({ type: () => [OrderListItemDto] }) recentOrders!: OrderListItemDto[]; }

export class UpdateAccountProfileDto {
  @ApiProperty({ minLength: 2, maxLength: 100 })
  @IsString()
  @Length(2, 100)
  fullName!: string;

  @ApiProperty({ required: false, example: '09121234567' })
  @IsOptional()
  @IsString()
  @Matches(/^09\d{9}$/, { message: 'phone must be a valid Iranian mobile number' })
  phone?: string;
}
