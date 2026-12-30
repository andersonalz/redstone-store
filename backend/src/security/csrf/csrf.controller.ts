import { Controller, Get, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { CsrfService } from './csrf.service';
import { CsrfTokenResponseDto } from './csrf.dto';

@ApiTags('Security')
@Controller('security')
export class CsrfController {
  constructor(private readonly csrf: CsrfService) {}

  @Get('csrf')
  @ApiOkResponse({ type: CsrfTokenResponseDto })
  token(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): CsrfTokenResponseDto {
    return { token: this.csrf.tokenFor(request, response) };
  }
}
