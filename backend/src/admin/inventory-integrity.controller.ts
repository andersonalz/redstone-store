import { Body, Controller, Get, Param, Post, Req, UseGuards } from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { AdminGuard, AuthGuard } from '../auth/guards';
import { traceFor, type TraceRequest } from '../common/logging/request-context';
import { InventoryLedgerIntegrityService } from '../orders/inventory-ledger-integrity.service';
import {
  InventoryIntegrityIssueDto,
  InventoryIntegrityJobDto,
  InventoryIntegrityReportDto,
  ManualReviewDto,
} from './dto/inventory-integrity.dto';
import { InventoryIntegrityJobService } from './inventory-integrity-job.service';

@ApiTags('Admin inventory integrity')
@Controller('admin/inventory-integrity')
@UseGuards(AuthGuard, AdminGuard)
export class InventoryIntegrityController {
  constructor(
    private readonly integrity: InventoryLedgerIntegrityService,
    private readonly jobs: InventoryIntegrityJobService,
  ) {}

  @Get()
  @ApiOkResponse({ type: InventoryIntegrityReportDto })
  inspect(@Req() request: TraceRequest): Promise<InventoryIntegrityReportDto> {
    return this.integrity.inspect(request.user!.id, traceFor(request).requestId);
  }

  @Post('jobs')
  @ApiCreatedResponse({ type: InventoryIntegrityJobDto })
  createJob(@Req() request: TraceRequest): Promise<InventoryIntegrityJobDto> {
    return this.jobs.create(request.user!.id, traceFor(request).requestId);
  }

  @Get('jobs/:jobId')
  @ApiOkResponse({ type: InventoryIntegrityJobDto })
  getJob(@Param('jobId') jobId: string): Promise<InventoryIntegrityJobDto> {
    return this.jobs.get(jobId);
  }

  @Post('issues/:issueId/repair')
  @ApiOkResponse({ type: InventoryIntegrityIssueDto })
  repair(
    @Param('issueId') issueId: string,
    @Req() request: TraceRequest,
  ): Promise<InventoryIntegrityIssueDto> {
    return this.integrity.repairIssue(issueId, request.user!.id, traceFor(request).requestId);
  }

  @Post('issues/:issueId/manual-review')
  @ApiOkResponse({ type: InventoryIntegrityIssueDto })
  manualReview(
    @Param('issueId') issueId: string,
    @Body() body: ManualReviewDto,
    @Req() request: TraceRequest,
  ): Promise<InventoryIntegrityIssueDto> {
    return this.integrity.markManualReview(issueId, request.user!.id, traceFor(request).requestId, body.reason);
  }
}
