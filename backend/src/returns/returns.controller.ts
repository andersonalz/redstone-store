import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBody,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiSecurity,
  ApiTags,
} from '@nestjs/swagger';
import { AdminGuard, AuthGuard } from '../auth/guards';
import {
  traceFor,
  type TraceRequest,
} from '../common/logging/request-context';
import { ReturnRequestDto } from '../orders/dto/return-request.dto';
import {
  AdminReturnDto,
  AdminReturnListDto,
  CustomerReturnDto,
} from './dto/return-response.dto';
import { UpdateReturnStatusDto } from './dto/update-return-status.dto';
import { ReturnManagementService } from './return-management.service';

@ApiTags('Returns')
@Controller('orders')
export class ReturnsController {
  constructor(private readonly returns: ReturnManagementService) {}

  @Post(':orderNumber/return')
  @UseGuards(AuthGuard)
  @ApiSecurity('csrf')
  @ApiBody({ type: ReturnRequestDto })
  @ApiCreatedResponse({ type: CustomerReturnDto })
  submit(
    @Req() request: TraceRequest,
    @Param('orderNumber') orderNumber: string,
    @Body() input: ReturnRequestDto,
  ): Promise<CustomerReturnDto> {
    return this.returns.submit(
      request.user!.id,
      orderNumber,
      input,
      traceFor(request),
    );
  }
}

@ApiTags('Admin returns')
@Controller('admin/returns')
@UseGuards(AuthGuard, AdminGuard)
export class AdminReturnsController {
  constructor(private readonly returns: ReturnManagementService) {}

  @Get()
  @ApiOkResponse({ type: AdminReturnListDto })
  async list(): Promise<AdminReturnListDto> {
    return { returns: await this.returns.listAdmin() };
  }

  @Patch(':id/status')
  @ApiBody({ type: UpdateReturnStatusDto })
  @ApiOkResponse({ type: AdminReturnDto })
  transition(
    @Param('id') id: string,
    @Body() input: UpdateReturnStatusDto,
    @Req() request: TraceRequest,
  ): Promise<AdminReturnDto> {
    return this.returns.transition(
      id,
      input,
      request.user!.id,
      traceFor(request),
    );
  }
}
