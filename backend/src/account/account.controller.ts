import { Body, Controller, Delete, Get, Param, Patch, Post, Req, UseGuards } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { AuthGuard } from '../auth/guards';
import { AccountOverviewDto, UpdateAccountProfileDto } from './dto/account-overview.dto';
import { AddressInputDto, UpdateAddressDto } from './dto/address.dto';
import { AccountService } from './account.service';

type AuthenticatedRequest = Request & { user: { id: string } };

@ApiTags('Account')
@Controller('account')
@UseGuards(AuthGuard)
export class AccountController {
  constructor(private readonly account: AccountService) {}

  @Get('overview')
  @ApiOkResponse({ type: AccountOverviewDto })
  overview(@Req() request: AuthenticatedRequest): Promise<AccountOverviewDto> {
    return this.account.overview(request.user.id);
  }

  @Patch('profile')
  profile(
    @Req() request: AuthenticatedRequest,
    @Body() input: UpdateAccountProfileDto,
  ): Promise<AccountOverviewDto> {
    return this.account.updateProfile(request.user.id, input);
  }

  @Get('addresses')
  addresses(@Req() request: AuthenticatedRequest) { return this.account.listAddresses(request.user.id); }

  @Post('addresses')
  createAddress(@Req() request: AuthenticatedRequest, @Body() input: AddressInputDto) { return this.account.createAddress(request.user.id, input); }

  @Patch('addresses/:id')
  updateAddress(@Req() request: AuthenticatedRequest, @Param('id') id: string, @Body() input: UpdateAddressDto) { return this.account.updateAddress(request.user.id, id, input); }

  @Delete('addresses/:id')
  deleteAddress(@Req() request: AuthenticatedRequest, @Param('id') id: string) { return this.account.deleteAddress(request.user.id, id); }

  @Post('addresses/:id/default')
  defaultAddress(@Req() request: AuthenticatedRequest, @Param('id') id: string) { return this.account.setDefaultAddress(request.user.id, id); }
}
