import { FinancePageDto } from '../dto/finance-list-response.dto';
import { FinanceQueryService } from '../finance-query.service';
import { FinanceListQueryDto } from '../dto/finance-list-query.dto';
import { Body, Controller, Get, Param, ParseUUIDPipe, Query, Post, Req, UseGuards } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { AdminGuard, AuthGuard } from '../../auth/guards';
import type { TraceRequest } from '../../common/logging/request-context';
import { FinancialReview } from '../../entities/entities';
import { FinancialReviewService } from '../../payments/financial-review.service';
import { PaymentReconciliationProcessor } from '../../payments/payment-reconciliation.processor';
import { PaymentReverseService } from '../../payments/payment-reverse.service';
import { ResolveFinancialReviewDto } from './dto/resolve-financial-review.dto';

@ApiTags('Admin Financial Review')
@Controller('admin')
@UseGuards(AuthGuard, AdminGuard)
export class FinancialReviewController {
  constructor(
    private readonly reviews: FinancialReviewService,
    private readonly reconciliation: PaymentReconciliationProcessor,
    private readonly reverse: PaymentReverseService,
    private readonly finance: FinanceQueryService,
  ) {}

  @Get('payment-attempts')
  @ApiOkResponse({ type: FinancePageDto })
  payments(@Query() input: FinanceListQueryDto) { return this.finance.list(input); }

  @Get('financial-reviews/search')
  @ApiOkResponse({ type: FinancePageDto })
  search(@Query() input: FinanceListQueryDto) { return this.finance.list(input, true); }

  @Get('financial-reviews')
  list(): Promise<FinancialReview[]> {
    return this.reviews.listOpen();
  }

  @Post('payments/:id/reconcile')
  async reconcile(@Param('id', ParseUUIDPipe) id: string, @Req() request: TraceRequest) {
    await this.finance.actionTarget(id, 'reconcile', request.user!.id);
    await this.reconciliation.reconcileAttempt(id, true);
    return { ok: true, status: await this.finance.currentStatus(id) };
  }

  @Post('payments/:id/reverse')
  async reversePayment(@Param('id', ParseUUIDPipe) id: string, @Req() request: TraceRequest) {
    await this.finance.actionTarget(id, 'reverse', request.user!.id);
    await this.reverse.request(id, 'ADMIN_REVERSE_REQUESTED');
    const outcome = await this.reverse.process(id);
    return { ok: true, outcome, status: await this.finance.currentStatus(id) };
  }

  @Post('financial-reviews/:id/resolve')
  @ApiOkResponse({ description: 'Financial review resolved after a confirmed Paid/Reverse/no-charge outcome.' })
  resolve(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() input: ResolveFinancialReviewDto,
    @Req() request: TraceRequest,
  ): Promise<FinancialReview> {
    return this.reviews.resolve(id, input.resolution, input.note, request.user!.id);
  }
}
