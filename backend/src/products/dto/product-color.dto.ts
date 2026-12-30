import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';

export class ProductColorDto {
  @ApiProperty({ example: 'گردویی', maxLength: 40 })
  @IsString()
  @MaxLength(40)
  @Matches(/\S/u)
  name!: string;

  @ApiProperty({ example: '#72533d', pattern: '^#[0-9a-fA-F]{6}$' })
  @IsString()
  @MaxLength(7)
  @Matches(/^#[0-9a-f]{6}$/i)
  hex!: string;

  @ApiPropertyOptional({ maxLength: 2048 })
  @IsOptional()
  @IsString()
  @MaxLength(2048)
  image?: string;

  @ApiPropertyOptional({ minimum: 0, maximum: 2147483647 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(2147483647)
  priceToman?: number;

  @ApiPropertyOptional({ minimum: 0, maximum: 2147483647 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(2147483647)
  stock?: number;
}
