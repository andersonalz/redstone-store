import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Brackets, DataSource } from 'typeorm';
import { AuditService } from '../audit/audit.service';
import { sanitizeLog } from '../common/logging/safe-log';
import { PaymentAttemptStatus as Status } from '../common/enums/payment-attempt-status.enum';
import { PaymentIntentStatus } from '../common/enums/payment-intent-status.enum';
import { FinancialReview, Order, PaymentIntent, PaymentTransaction, User } from '../entities/entities';
import { FinanceListQueryDto } from './dto/finance-list-query.dto';

export type FinanceRow = {
  id: string; reviewId?: string; orderId: string; orderNumber: string; recipientName: string; phone: string;
  attemptId: string; attemptNumber: number; provider: string; amountRial: string; status: Status;
  referenceNumber: string | null; rrn: string | null; traceNumber: string | null;
  errorCode: string | null; errorMessage: string | null; createdAt: Date | string; paidAt: Date | string | null;
  nextRetryAt: Date | string | null; verifyAttemptCount: number; reverseAttemptCount: number;
  hasGatewayToken?: boolean;
  orderPaymentStatus?: string;
  intentStatus: string; primaryAttemptId: string | null;
  reviewStatus?: string; reason?: string; details?: unknown; resolution?: string | null;
  resolutionNote?: string | null; resolvedAt?: Date | string | null; resolvedByName?: string | null;
};

export function financeActions(row: Pick<FinanceRow, 'status' | 'provider' | 'referenceNumber' | 'intentStatus' | 'primaryAttemptId' | 'attemptId' | 'hasGatewayToken' | 'orderPaymentStatus'>) {
  const primaryPaid = row.intentStatus === PaymentIntentStatus.SUCCEEDED && row.primaryAttemptId === row.attemptId;
  return {
    canReconcile: ![Status.SUCCEEDED, Status.REVERSED, Status.CREATED].includes(row.status) && (row.provider !== 'sep' || row.status === Status.TOKEN_REQUESTING || [Status.REVERSE_PENDING, Status.REVERSE_RETRY_PENDING].includes(row.status) || Boolean(row.hasGatewayToken)),
    canReverse: Boolean(row.referenceNumber) && !primaryPaid && [Status.MANUAL_REVIEW, Status.SUCCEEDED, Status.REVERSE_PENDING, Status.REVERSE_RETRY_PENDING].includes(row.status),
    resolutions: [
      ...(row.status === Status.SUCCEEDED && row.orderPaymentStatus === 'paid' ? ['paid'] : []),
      ...(row.status === Status.REVERSED ? ['reversed'] : []),
      ...([Status.MANUAL_REVIEW, Status.FAILED_CONFIRMED, Status.CANCELED_CONFIRMED, Status.EXPIRED].includes(row.status) ? ['no_charge_confirmed'] : []),
    ],
  };
}

@Injectable()
export class FinanceQueryService {
  constructor(private readonly db: DataSource, private readonly audit: AuditService) {}
  private query() {
    return this.db.getRepository(PaymentTransaction).createQueryBuilder('payment')
      .innerJoin(Order, 'orders', 'orders.id = payment.orderId')
      .innerJoin(PaymentIntent, 'intent', 'intent.id = payment.intentId');
  }
  async list(input: FinanceListQueryDto, reviews = false) {
    if (reviews ? !['all', 'open', 'resolved'].includes(input.status) : ['open', 'resolved'].includes(input.status)) throw new BadRequestException('فیلتر وضعیت معتبر نیست.');
    if (input.from && input.to && input.from > input.to) throw new BadRequestException('تاریخ شروع باید قبل از تاریخ پایان باشد.');
    const query = this.query();
    if (reviews) query.innerJoin(FinancialReview, 'review', 'review.paymentTransactionId = payment.id').leftJoin(User, 'resolver', 'resolver.id = review.resolvedBy');
    const term = input.q.trim().replace(/[۰-۹]/g, (digit) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit)));
    if (term) query.andWhere(new Brackets((qb) => {
      qb.where('strpos(lower(orders.orderNumber), lower(:term)) > 0')
        .orWhere('strpos(lower(orders.recipientName), lower(:term)) > 0')
        .orWhere('strpos(orders.phone, :term) > 0')
        .orWhere('strpos(cast(payment.id as text), :term) > 0')
        .orWhere("strpos(lower(coalesce(payment.referenceNumber, '')), lower(:term)) > 0")
        .orWhere("strpos(lower(coalesce(payment.rrn, '')), lower(:term)) > 0")
        .orWhere("strpos(lower(coalesce(payment.traceNumber, '')), lower(:term)) > 0")
        .orWhere("strpos(lower(coalesce(payment.errorCode, '')), lower(:term)) > 0");
      if (reviews) qb.orWhere('strpos(lower(review.reason), lower(:term)) > 0').orWhere('strpos(cast(review.id as text), :term) > 0');
    }), { term });
    const dateField = reviews ? 'review.createdAt' : 'payment.createdAt';
    if (input.status !== 'all') query.andWhere(`${reviews ? 'review' : 'payment'}.status = :status`, { status: input.status });
    if (input.provider !== 'all') query.andWhere('payment.provider = :provider', { provider: input.provider });
    // Date inputs represent Tehran calendar days; UTC storage uses +03:30 boundaries.
    if (input.from) query.andWhere(`${dateField} >= :from`, { from: new Date(`${input.from}T00:00:00+03:30`) });
    if (input.to) query.andWhere(`${dateField} < :to`, { to: new Date(new Date(`${input.to}T00:00:00+03:30`).getTime() + 86400000) });
    const summaryQuery = query.clone().select('COUNT(*)', 'total')
      .addSelect("COUNT(*) FILTER (WHERE payment.status = 'succeeded')", 'succeeded')
      .addSelect("COUNT(*) FILTER (WHERE payment.status IN ('manual_review','reverse_pending','reverse_retry_pending'))", 'attention')
      .addSelect("COUNT(*) FILTER (WHERE payment.status IN ('failed_confirmed','canceled_confirmed','expired'))", 'failed');
    if (reviews) summaryQuery.addSelect("COUNT(*) FILTER (WHERE review.status = 'open')", 'open').addSelect("COUNT(*) FILTER (WHERE review.status = 'resolved')", 'resolved');
    const summary = await summaryQuery.getRawOne<Record<string, string>>();
    query.select('payment.id', 'attemptId').addSelect('payment.id', 'id')
      .addSelect('orders.id', 'orderId').addSelect('orders.orderNumber', 'orderNumber')
      .addSelect('orders.paymentStatus', 'orderPaymentStatus').addSelect('orders.recipientName', 'recipientName').addSelect('orders.phone', 'phone')
      .addSelect('payment.attemptNumber', 'attemptNumber').addSelect('payment.provider', 'provider')
      .addSelect('payment.amountRial', 'amountRial').addSelect('payment.status', 'status')
      .addSelect('payment.referenceNumber', 'referenceNumber').addSelect('payment.rrn', 'rrn')
      .addSelect('payment.traceNumber', 'traceNumber').addSelect('payment.errorCode', 'errorCode')
      .addSelect('payment.errorMessage', 'errorMessage').addSelect('payment.createdAt', 'createdAt')
      .addSelect('payment.paidAt', 'paidAt').addSelect('payment.nextRetryAt', 'nextRetryAt')
      .addSelect('payment.verifyAttemptCount', 'verifyAttemptCount').addSelect('payment.reverseAttemptCount', 'reverseAttemptCount')
      .addSelect('payment.gatewayToken IS NOT NULL', 'hasGatewayToken').addSelect('intent.status', 'intentStatus').addSelect('intent.succeededAttemptId', 'primaryAttemptId');
    if (reviews) query.addSelect('review.id', 'id').addSelect('review.status', 'reviewStatus')
      .addSelect('review.reason', 'reason').addSelect('review.details', 'details')
      .addSelect('review.resolution', 'resolution').addSelect('review.resolutionNote', 'resolutionNote')
      .addSelect('resolver.fullName', 'resolvedByName').addSelect('review.resolvedAt', 'resolvedAt').addSelect('review.createdAt', 'createdAt');
    const direction = input.sort === 'oldest' ? 'ASC' : 'DESC';
    const rows = await query.orderBy(dateField, direction).addOrderBy(reviews ? 'review.id' : 'payment.id', direction)
      .limit(20).offset((input.page - 1) * 20).getRawMany<FinanceRow>();
    return {
      items: rows.map((row) => ({ ...row, details: reviews ? sanitizeLog(row.details) : undefined, errorMessage: sanitizeLog(row.errorMessage), actions: financeActions(row) })),
      total: Number(summary?.total ?? 0), page: input.page, pageSize: 20,
      summary: Object.fromEntries(Object.entries(summary ?? {}).map(([key, value]) => [key, Number(value)])),
      checkedAt: new Date().toISOString(),
    };
  }
  async actionTarget(id: string, action: 'reconcile' | 'reverse', actorId: string) {
    const payment = await this.db.getRepository(PaymentTransaction).findOneBy({ id });
    if (!payment) throw new NotFoundException('تلاش پرداخت پیدا نشد.');
    const intent = await this.db.getRepository(PaymentIntent).findOneBy({ id: payment.intentId });
    const allowed = financeActions({ ...payment, hasGatewayToken: Boolean(payment.gatewayToken), attemptId: payment.id, intentStatus: intent?.status ?? '', primaryAttemptId: intent?.succeededAttemptId ?? null });
    if (action === 'reverse' ? !allowed.canReverse : !allowed.canReconcile) throw new ConflictException('این عملیات برای وضعیت فعلی پرداخت مجاز نیست. اطلاعات را تازه‌سازی کنید.');
    await this.audit.record({ action: `payment.admin_${action}_requested`, entityType: 'payment', entityId: id, actorUserId: actorId, details: { status: payment.status, orderId: payment.orderId } });
  }
  async currentStatus(id: string) {
    return (await this.db.getRepository(PaymentTransaction).findOneByOrFail({ id })).status;
  }
}
