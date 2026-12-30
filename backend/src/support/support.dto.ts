import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsUUID, IsEmail, IsIn, IsOptional, IsString, Length, Matches, MaxLength } from 'class-validator';

export class CreateContactMessageDto {
  @ApiProperty() @IsString() @Length(2, 100) name!: string;
  @ApiProperty({ example: '09121234567' }) @Matches(/^09\d{9}$/) phone!: string;
  @ApiProperty() @IsIn(['selection', 'assembly', 'order', 'other']) subject!: string;
  @ApiProperty() @IsString() @Length(5, 4000) message!: string;
}

export class CreateSparePartRequestDto {
  @ApiProperty() @IsString() @Length(3, 80) orderNumber!: string;
  @ApiProperty({ example: '09121234567' }) @Matches(/^09\d{9}$/) phone!: string;
  @ApiProperty() @IsString() @Length(2, 160) productReference!: string;
  @ApiProperty() @IsString() @Length(1, 40) sheetNumber!: string;
  @ApiProperty() @IsString() @Length(1, 40) partNumber!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(2000) description?: string;
}

export class NewsletterSubscriptionDto {
  @ApiProperty() @IsEmail() @MaxLength(254) email!: string;
}

export class UpdateContactStatusDto {
  @ApiProperty({ enum: ['new', 'in_progress', 'resolved'] })
  @IsIn(['new', 'in_progress', 'resolved'])
  status!: 'new' | 'in_progress' | 'resolved';
}

export class UpdateSparePartStatusDto {
  @ApiProperty({ enum: ['submitted', 'reviewing', 'fulfilled', 'rejected'] })
  @IsIn(['submitted', 'reviewing', 'fulfilled', 'rejected'])
  status!: 'submitted' | 'reviewing' | 'fulfilled' | 'rejected';
}

export class SendSupportMessageDto {
  @ApiProperty() @IsUUID() id!: string;
  @ApiProperty() @IsUUID() recipientId!: string;
  @ApiProperty() @IsString() @Matches(/\S/) @Length(1, 160) subject!: string;
  @ApiProperty() @IsString() @Matches(/\S/) @Length(1, 4000) body!: string;
}
