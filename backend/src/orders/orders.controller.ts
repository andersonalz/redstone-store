import { Body, Controller, Get, Param, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBody, ApiCreatedResponse, ApiOkResponse, ApiSecurity, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { AuthGuard } from '../auth/guards';
import {
  CheckoutQuoteDto,
  CheckoutQuoteRequestDto,
  CheckoutResponseDto,
  CancelForRecheckoutResponseDto,
  CouponValidationResponseDto,
  CreateCheckoutDto,
  ValidateCouponDto,
} from './dto/checkout.dto';
import { ShippingMethodsResponseDto } from './dto/shipping-method.dto';
import {
  OrderDetailDto,
  OrderListItemDto,
  OrderPaymentStatusDto,
} from './dto/order-response.dto';
import { OrdersService } from './orders.service';
import { traceFor, type TraceRequest } from '../common/logging/request-context';

type AuthenticatedRequest = Request & { user: { id: string } };

@ApiTags('Checkout and orders')
@Controller()
export class OrdersController {
  constructor(private readonly orders: OrdersService) {}

  @Get('checkout/shipping-methods')
  @ApiOkResponse({ type: ShippingMethodsResponseDto })
  shippingMethods(): Promise<ShippingMethodsResponseDto> {
    return this.orders.getShippingMethods();
  }

  @Post('checkout/quote')
  @ApiSecurity('csrf')
  @ApiBody({ type: CheckoutQuoteRequestDto })
  @ApiOkResponse({ type: CheckoutQuoteDto })
  quote(
    @Body() body: CheckoutQuoteRequestDto,
    @Req() request: Request,
  ): Promise<CheckoutQuoteDto> {
    const sessionHeader = request.headers['x-checkout-session'];
    return this.orders.quote(body, {
      sessionIdentifier:
        typeof sessionHeader === 'string' ? sessionHeader : null,
      ip: request.ip || request.socket.remoteAddress || null,
    });
  }

  @Post('checkout')
  @UseGuards(AuthGuard)
  @ApiSecurity('csrf')
  @ApiBody({ type: CreateCheckoutDto })
  @ApiCreatedResponse({ type: CheckoutResponseDto })
  checkout(
    @Req() request: AuthenticatedRequest,
    @Body() body: CreateCheckoutDto,
  ): Promise<CheckoutResponseDto> {
    return this.orders.checkout(request.user.id, body, traceFor(request as TraceRequest));
  }

  @Post('orders/:orderId/cancel-for-recheckout')
  @UseGuards(AuthGuard)
  @ApiSecurity('csrf')
  @ApiOkResponse({ type: CancelForRecheckoutResponseDto })
  cancelForRecheckout(
    @Req() request: AuthenticatedRequest,
    @Param('orderId') orderId: string,
  ): Promise<CancelForRecheckoutResponseDto> {
    return this.orders.cancelForRecheckout(
      request.user.id,
      orderId,
      traceFor(request as TraceRequest),
    );
  }

  @Post('coupons/validate')
  @ApiSecurity('csrf')
  @ApiBody({ type: ValidateCouponDto })
  @ApiOkResponse({ type: CouponValidationResponseDto })
  coupon(@Body() body: ValidateCouponDto): Promise<CouponValidationResponseDto> {
    return this.orders.validateCoupon(body.code, body.subtotalToman);
  }

  @Get('orders')
  @UseGuards(AuthGuard)
  @ApiOkResponse({ type: [OrderListItemDto] })
  list(@Req() request: AuthenticatedRequest): Promise<OrderListItemDto[]> {
    return this.orders.listOrders(request.user.id);
  }

  @Get('orders/:orderNumber/payment-status')
  @UseGuards(AuthGuard)
  @ApiOkResponse({ type: OrderPaymentStatusDto })
  paymentStatus(
    @Req() request: AuthenticatedRequest,
    @Param('orderNumber') orderNumber: string,
  ): Promise<OrderPaymentStatusDto> {
    return this.orders.getPaymentStatus(request.user.id, orderNumber);
  }

  @Get('orders/:orderNumber/checkout-snapshot')
  @UseGuards(AuthGuard)
  @ApiOkResponse({ type: CheckoutResponseDto })
  checkoutSnapshot(
    @Req() request: AuthenticatedRequest,
    @Param('orderNumber') orderNumber: string,
  ): Promise<CheckoutResponseDto> {
    return this.orders.getCheckoutSnapshot(request.user.id, orderNumber);
  }

  @Get('orders/:orderNumber')
  @UseGuards(AuthGuard)
  @ApiOkResponse({ type: OrderDetailDto })
  detail(
    @Req() request: AuthenticatedRequest,
    @Param('orderNumber') orderNumber: string,
  ): Promise<OrderDetailDto> {
    return this.orders.getOrder(request.user.id, orderNumber);
  }

}
