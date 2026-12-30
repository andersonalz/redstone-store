import { AdminListQueryDto } from './dto/admin-list-query.dto';
import { PaymentSettingsService } from '../payments/payment-settings.service';
import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Query,
  Patch,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBody,
  ApiConsumes,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiSecurity,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { AdminGuard, AuthGuard } from '../auth/guards';
import { ApiSuccessDto } from '../common/dto/api-response.dto';
import { traceFor, type TraceRequest } from '../common/logging/request-context';
import { ProductResponseDto } from '../products/dto/product-response.dto';
import {
  AdminOrderTransitionResultDto,
  AdminOverviewDto,
  AdminPaymentListDto,
} from './dto/admin-overview.dto';
import {
  CreateProductDto,
  EditPaymentConfigurationDto,
  UpdateGatewaySettingsDto,
  UpdateProductDto,
} from './dto/admin.dto';
import { UpdateOrderStatusDto } from './dto/update-order-status.dto';
import { AdminOverviewService } from './admin-overview.service';
import { AdminService } from './admin.service';
import { OrderAdminLifecycleService } from './order-admin-lifecycle.service';
import { ProductImageUploadService } from './product-image-upload.service';

@ApiTags('Admin')
@Controller('admin')
@UseGuards(AuthGuard, AdminGuard)
export class AdminController {
  constructor(
    private readonly admin: AdminService,
    private readonly overviewService: AdminOverviewService,
    private readonly orderLifecycle: OrderAdminLifecycleService,
    private readonly imageUploads: ProductImageUploadService,
    private readonly paymentSettings: PaymentSettingsService,
  ) {}

  @Get('products')
  listProducts(@Query() input: AdminListQueryDto) { return this.overviewService.listProducts(input); }

  @Get('orders')
  listOrders(@Query() input: AdminListQueryDto) { return this.overviewService.listOrders(input); }

  @Get('orders/:id/details')
  orderDetails(@Param('id', ParseUUIDPipe) id: string) { return this.overviewService.orderDetails(id); }

  @Get('overview')
  @ApiOkResponse({ type: AdminOverviewDto })
  overview(): Promise<AdminOverviewDto> {
    return this.overviewService.getOverview();
  }

  @Get('payments')
  @ApiOkResponse({ type: AdminPaymentListDto })
  payments(): Promise<AdminPaymentListDto> {
    return this.overviewService.getPaymentAttempts();
  }

  @Get('products/:id')
  @ApiOkResponse({ type: ProductResponseDto })
  product(@Param('id', ParseIntPipe) id: number): Promise<ProductResponseDto> {
    return this.admin.getProduct(id);
  }

  @Post('products')
  @ApiBody({ type: CreateProductDto })
  @ApiCreatedResponse({ type: ProductResponseDto })
  createProduct(
    @Body() input: CreateProductDto,
    @Req() request: TraceRequest,
  ): Promise<ProductResponseDto> {
    return this.admin.createProduct(input, request.user!.id, traceFor(request));
  }

  @Post('uploads/products')
  @ApiConsumes('multipart/form-data')
  @ApiSecurity('csrf')
  async uploadProductImages(
    @Req() request: TraceRequest,
  ): Promise<Awaited<ReturnType<ProductImageUploadService['upload']>>> {
    return this.imageUploads.upload(request, request.user!.id, traceFor(request));
  }

  @Patch('products/:id')
  @ApiBody({ type: UpdateProductDto })
  @ApiOkResponse({ type: ProductResponseDto })
  updateProduct(
    @Param('id', ParseIntPipe) id: number,
    @Body() input: UpdateProductDto,
    @Req() request: TraceRequest,
  ): Promise<ProductResponseDto> {
    return this.admin.updateProduct(
      id,
      input,
      request.user!.id,
      traceFor(request),
    );
  }

  @Delete('products/:id')
  @ApiOkResponse({ type: ApiSuccessDto })
  archiveProduct(
    @Param('id', ParseIntPipe) id: number,
    @Req() request: TraceRequest,
  ): Promise<{ ok: true }> {
    return this.admin.archiveProduct(id, request.user!.id, traceFor(request));
  }

  @Patch('orders/:id/status')
  @ApiBody({ type: UpdateOrderStatusDto })
  @ApiOkResponse({ type: AdminOrderTransitionResultDto })
  order(
    @Param('id') id: string,
    @Body() input: UpdateOrderStatusDto,
    @Req() request: TraceRequest,
  ): Promise<AdminOrderTransitionResultDto> {
    return this.orderLifecycle.transition(
      id,
      input,
      request.user!.id,
      traceFor(request),
    );
  }

  @Patch('settings')
  @ApiBody({ type: UpdateGatewaySettingsDto })
  @ApiOkResponse({ type: ApiSuccessDto })
  setting(
    @Body() input: UpdateGatewaySettingsDto,
  ): Promise<{ ok: true }> {
    return this.admin.updateGatewaySettings(input);
  }

  @Patch('integrations')
  updateIntegrations(@Body() input: EditPaymentConfigurationDto, @Req() request: TraceRequest) {
    return this.paymentSettings.save(input.values, request.user!.id);
  }

  @Get('integrations')
  integrations() {
    return this.admin.getIntegrations();
  }

  @Get('orders/export')
  async export(@Res() response: Response): Promise<void> {
    const csv = await this.admin.exportOrdersCsv();
    response
      .header('Content-Type', 'text/csv; charset=utf-8')
      .attachment('redstone-orders.csv')
      .send(csv);
  }
}
