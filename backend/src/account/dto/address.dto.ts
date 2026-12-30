import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsOptional, IsString, Length, Matches, MaxLength } from 'class-validator';

export class AddressInputDto {
  @ApiPropertyOptional({ example: 'خانه' }) @IsOptional() @IsString() @Length(2, 50) title?: string;
  @ApiProperty() @IsString() @Length(2, 100) recipientName!: string;
  @ApiProperty({ example: '09121234567' }) @Matches(/^09\d{9}$/) phone!: string;
  @ApiProperty() @IsString() @Length(2, 80) province!: string;
  @ApiProperty() @IsString() @Length(2, 100) city!: string;
  @ApiProperty() @IsString() @Length(2, 160) street!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(160) alley?: string;
  @ApiProperty() @IsString() @Length(1, 20) plaque!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(20) unit?: string;
  @ApiProperty({ example: '1234567890' }) @Matches(/^\d{10}$/) postalCode!: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isDefault?: boolean;
}

export class UpdateAddressDto extends AddressInputDto {}
