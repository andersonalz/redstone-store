import { ApiProperty } from '@nestjs/swagger';

export class CsrfTokenResponseDto {
  @ApiProperty({
    description: 'Mirror this token in the X-CSRF-Token header on unsafe requests.',
  })
  token!: string;
}
