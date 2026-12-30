import {
  Controller,
  Get,
  Param,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import {
  ApiOkResponse,
  ApiResponse,
  ApiSecurity,
  ApiTags,
} from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { AuthGuard } from '../auth/guards';
import {
  setTrace,
  traceFor,
  type TraceRequest,
} from '../common/logging/request-context';
import {
  PaymentGatewayConfigDto,
  PaymentOrderParamsDto,
  ResumePaymentResponseDto,
  StartPaymentResponseDto,
} from './dto/payment.dto';
import {
  PaymentsService,
  RawSepCallbackPayload,
} from './payments.service';

type AuthenticatedRequest = Request & { user: { id: string } };

@ApiTags('Payments')
@Controller('payments')
export class PaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  @Get('config')
  @ApiOkResponse({ type: PaymentGatewayConfigDto })
  config(): PaymentGatewayConfigDto {
    return this.payments.getGatewayConfig();
  }

  @Post('sep/start/:orderId')
  @UseGuards(AuthGuard)
  @ApiSecurity('csrf')
  @ApiOkResponse({ type: StartPaymentResponseDto })
  async startSep(
    @Req() request: AuthenticatedRequest,
    @Param() params: PaymentOrderParamsDto,
  ): Promise<StartPaymentResponseDto> {
    const response = await this.payments.startSepPayment(
      params.orderId,
      request.user.id,
      traceFor(request as TraceRequest),
    );
    setTrace(request as TraceRequest, {
      ...traceFor(request as TraceRequest),
      orderId: params.orderId,
      paymentTransactionId: response.paymentTransactionId,
      provider: response.provider,
      attemptNumber: response.attemptNumber,
      status: 'redirected',
    });
    return response;
  }

  @Get('orders/:orderId/resume')
  @UseGuards(AuthGuard)
  @ApiOkResponse({ type: ResumePaymentResponseDto })
  resume(
    @Req() request: AuthenticatedRequest,
    @Param() params: PaymentOrderParamsDto,
  ): Promise<ResumePaymentResponseDto> {
    return this.payments.resumeSepPayment(params.orderId, request.user.id);
  }

  @Post('orders/:orderId/start')
  @UseGuards(AuthGuard)
  @ApiSecurity('csrf')
  @ApiOkResponse({ type: StartPaymentResponseDto })
  startOrder(@Req() request: AuthenticatedRequest, @Param() params: PaymentOrderParamsDto): Promise<StartPaymentResponseDto> {
    return this.payments.startOrderPayment(params.orderId, request.user.id, traceFor(request as TraceRequest));
  }

  @Post('zarinpal/start/:orderId')
  @UseGuards(AuthGuard)
  @ApiSecurity('csrf')
  @ApiOkResponse({ type: StartPaymentResponseDto })
  startZarinpal(@Req() request: AuthenticatedRequest, @Param() params: PaymentOrderParamsDto): Promise<StartPaymentResponseDto> {
    return this.payments.startZarinpalPayment(params.orderId, request.user.id, traceFor(request as TraceRequest));
  }

  @Get('zarinpal/callback')
  @ApiResponse({ status: 303, description: 'Persists callback and redirects to the frontend result page.' })
  async zarinpalCallback(@Req() request: Request, @Res() response: Response): Promise<void> {
    const outcome = await this.payments.handleZarinpalCallback(rawCallbackPayload(request));
    response.redirect(303, this.payments.buildFrontendResultUrl(outcome.orderNumber));
  }

  @Post('orders/:orderId/retry')
  @UseGuards(AuthGuard)
  @ApiSecurity('csrf')
  @ApiOkResponse({ type: StartPaymentResponseDto })
  retry(
    @Req() request: AuthenticatedRequest,
    @Param() params: PaymentOrderParamsDto,
  ): Promise<StartPaymentResponseDto> {
    return this.payments.startOrderPayment(
      params.orderId,
      request.user.id,
      traceFor(request as TraceRequest),
    );
  }

  @Get('sep/callback')
  @ApiResponse({ status: 303, description: 'Redirects to the frontend result page.' })
  callbackGet(
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    return this.processCallback(request, response);
  }

  /**
   * Public, CSRF-exempt bank callback. It only durably persists the event;
   * server-to-server Verify and finalization are performed by the worker.
   */
  @Post('sep/callback')
  @ApiResponse({ status: 303, description: 'Redirects to the frontend result page.' })
  callbackPost(
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    return this.processCallback(request, response);
  }

  private async processCallback(
    request: Request,
    response: Response,
  ): Promise<void> {
    const payload = rawCallbackPayload(request);
    const outcome = await this.payments.handleSepCallback(payload);
    response.redirect(
      303,
      this.payments.buildFrontendResultUrl(outcome.orderNumber),
    );
  }
}

function rawCallbackPayload(request: Request): RawSepCallbackPayload {
  return {
    method: request.method.toUpperCase(),
    query: toPlainRecord(request.query),
    body: toPlainRecord(request.body),
  };
}

function toPlainRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return {};
  }
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>),
  );
}
