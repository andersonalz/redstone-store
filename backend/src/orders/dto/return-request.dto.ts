import { ApiProperty } from '@nestjs/swagger';
import { IsIn, IsNotEmpty, IsString, Length } from 'class-validator';
export class ReturnRequestDto { @ApiProperty({ enum: ['cancel', 'return'] }) @IsIn(['cancel', 'return']) kind!: 'cancel' | 'return'; @ApiProperty() @IsString() @IsNotEmpty() @Length(3, 1000) reason!: string; }
