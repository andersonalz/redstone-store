import type { TraceRequest } from '../common/logging/request-context';
import { Body, DefaultValuePipe, ParseIntPipe, ParseUUIDPipe, Query, Req, Controller, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { AdminGuard, AuthGuard } from '../auth/guards';
import {
  SendSupportMessageDto,
  CreateContactMessageDto,
  CreateSparePartRequestDto,
  NewsletterSubscriptionDto,
  UpdateContactStatusDto,
  UpdateSparePartStatusDto,
} from './support.dto';
import { SupportService } from './support.service';

@ApiTags('Support')
@Controller('support')
export class SupportController {
  constructor(private readonly support: SupportService) {}

  @Get('messages')
  @UseGuards(AuthGuard)
  messages(@Req() request: TraceRequest, @Query('page', new DefaultValuePipe(1), ParseIntPipe) page: number) {
    return this.support.userMessages(request.user!.id, Math.max(1, Math.min(page, 10000)));
  }

  @Patch('messages/:id/read')
  @UseGuards(AuthGuard)
  readMessage(@Req() request: TraceRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.support.readMessage(request.user!.id, id);
  }

  @Post('contact')
  @ApiCreatedResponse()
  contact(@Body() input: CreateContactMessageDto) {
    return this.support.createContact(input);
  }

  @Post('spare-parts')
  @ApiCreatedResponse()
  spareParts(@Body() input: CreateSparePartRequestDto) {
    return this.support.createSparePart(input);
  }
}

@ApiTags('Newsletter')
@Controller('newsletter')
export class NewsletterController {
  constructor(private readonly support: SupportService) {}

  @Post('subscribe')
  @ApiCreatedResponse()
  subscribe(@Body() input: NewsletterSubscriptionDto) {
    return this.support.subscribe(input);
  }
}

@ApiTags('Admin support')
@Controller('admin/support')
@UseGuards(AuthGuard, AdminGuard)
export class AdminSupportController {
  constructor(private readonly support: SupportService) {}

  @Get('recipients')
  recipients(@Query('q') query = '') { return this.support.recipients(query); }

  @Get('sent')
  sent(@Query('page', new DefaultValuePipe(1), ParseIntPipe) page: number) {
    return this.support.sentMessages(Math.max(1, Math.min(page, 10000)));
  }

  @Post('messages')
  send(@Req() request: TraceRequest, @Body() input: SendSupportMessageDto) {
    return this.support.sendMessage(request.user!.id, input);
  }

  @Get()
  @ApiOkResponse()
  list(@Query('page', new DefaultValuePipe(1), ParseIntPipe) page: number, @Query('q') query = '', @Query('status') status = 'all') {
    return this.support.adminList(Math.max(1, Math.min(page, 10000)), query, status);
  }

  @Patch('contacts/:id')
  updateContact(@Param('id', ParseUUIDPipe) id: string, @Body() input: UpdateContactStatusDto) {
    return this.support.updateContact(id, input);
  }

  @Patch('spare-parts/:id')
  updateSparePart(@Param('id', ParseUUIDPipe) id: string, @Body() input: UpdateSparePartStatusDto) {
    return this.support.updateSparePart(id, input);
  }
}
