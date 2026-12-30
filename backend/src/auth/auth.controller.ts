import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { IsEmail, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';
import type { Request, Response } from 'express';
import { AuthService } from './auth.service';
import { AuthGuard } from './guards';
import {
  sessionCookieOptions,
  sessionCookieScopeOptions,
} from '../security/cookie/cookie-options';
import { CsrfService } from '../security/csrf/csrf.service';

class Credentials {
  @ApiProperty({ example: 'customer@example.com' })
  @IsEmail()
  email!: string;

  @ApiProperty({ minLength: 8 })
  @IsString()
  @MinLength(8)
  password!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  fullName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  phone?: string;
}

class PasswordResetRequestDto {
  @ApiProperty({ example: 'customer@example.com' })
  @IsEmail()
  email!: string;
}

class PasswordResetConfirmDto {
  @ApiProperty()
  @IsString()
  @MinLength(32)
  @MaxLength(256)
  token!: string;

  @ApiProperty({ minLength: 8, maxLength: 128 })
  @IsString()
  @MinLength(8)
  @MaxLength(128)
  @Matches(/^(?=.*[A-Za-z])(?=.*\d).+$/, {
    message: 'password must contain at least one letter and one number',
  })
  password!: string;
}

@ApiTags('Auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly csrf: CsrfService,
  ) {}

  private setSession(response: Response, token: string): void {
    response.cookie('redstone_session', token, sessionCookieOptions());
    this.csrf.issue(response);
  }

  @Post('register')
  @HttpCode(HttpStatus.OK)
  async register(
    @Body() body: Credentials,
    @Res({ passthrough: true }) response: Response,
  ) {
    const user = await this.auth.register({
      ...body,
      fullName: body.fullName ?? '',
    });
    this.setSession(response, await this.auth.issueSession(user.id));
    return { user };
  }

  @Post('login')
  @HttpCode(HttpStatus.OK)
  async login(
    @Body() body: Credentials,
    @Res({ passthrough: true }) response: Response,
  ) {
    const user = await this.auth.login(body.email, body.password);
    this.setSession(response, await this.auth.issueSession(user.id));
    return { user };
  }

  @Post('logout')
  @HttpCode(HttpStatus.OK)
  async logout(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    await this.auth.revoke(request.cookies?.redstone_session);
    response.clearCookie('redstone_session', sessionCookieScopeOptions());
    this.csrf.clear(response);
    return { ok: true as const };
  }

  @Post('password-reset/request')
  @HttpCode(HttpStatus.OK)
  requestPasswordReset(@Body() body: PasswordResetRequestDto) {
    return this.auth.requestPasswordReset(body.email);
  }

  @Post('password-reset/confirm')
  @HttpCode(HttpStatus.OK)
  confirmPasswordReset(@Body() body: PasswordResetConfirmDto) {
    return this.auth.confirmPasswordReset(body.token, body.password);
  }

  @Get('me')
  @UseGuards(AuthGuard)
  me(@Req() request: Request) {
    return { user: (request as Request & { user: unknown }).user };
  }
}
