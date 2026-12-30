import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class ApiSuccessDto {
  @ApiProperty({ example: true })
  ok!: true;
}

export class PaginationDto {
  @ApiProperty({ example: 1 }) page!: number;
  @ApiProperty({ example: 20 }) pageSize!: number;
  @ApiProperty({ example: 0 }) total!: number;
}

export class ApiErrorDto {
  @ApiProperty({ example: 400 }) statusCode!: number;
  @ApiProperty({ example: 'VALIDATION_ERROR' }) code!: string;
  @ApiProperty({ example: 'اطلاعات ارسالی معتبر نیست.' }) message!: string;
  @ApiPropertyOptional({ type: [String] }) details?: string[];
}
