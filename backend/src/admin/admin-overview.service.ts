import { AdminListQueryDto } from './dto/admin-list-query.dto';
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Brackets, In, IsNull, Repository } from 'typeorm';
import { PaymentAttemptStatus } from '../common/enums/payment-attempt-status.enum';
import { ReturnStatus } from '../common/enums/return-status.enum';
import {
  Order,
  PaymentIntent,
  PaymentTransaction,
  Product,
  ReturnRequest,
} from '../entities/entities';
import {
  AdminMetricsDto,
  AdminOrderDto,
  AdminOverviewDto,
  AdminPaymentAttemptDto,
  AdminPaymentListDto,
  AdminProductDto,
} from './dto/admin-overview.dto';
import { paymentStatusFromIntent } from '../payments/payment-intent.service';

const LOW_STOCK_THRESHOLD = 5;
const OPEN_RETURN_STATUSES = [
  ReturnStatus.SUBMITTED,
  ReturnStatus.APPROVED,
  ReturnStatus.RECEIVED,
  ReturnStatus.REFUND_PENDING,
  ReturnStatus.REFUND_FAILED,
] as const;

type OrderAggregateRow = {
  totalOrders: string;
  paidRevenueToman: string;
  pendingPaymentOrders: string;
  processingOrders: string;
  shippedOrders: string;
};

@Injectable()
export class AdminOverviewService {
  constructor(
    @InjectRepository(Order) private readonly orders: Repository<Order>,
    @InjectRepository(Product) private readonly products: Repository<Product>,
    @InjectRepository(ReturnRequest)
    private readonly returns: Repository<ReturnRequest>,
    @InjectRepository(PaymentTransaction)
    private readonly payments: Repository<PaymentTransaction>,
    @InjectRepository(PaymentIntent)
    private readonly paymentIntents: Repository<PaymentIntent>,
  ) {}

  async getOverview(): Promise<AdminOverviewDto> {
    const [metrics, orders, products] = await Promise.all([
      this.getMetrics(),
      this.orders.find({ take: 100, order: { createdAt: 'DESC' } }),
      this.products.find({ where: { parentProductId: IsNull() }, order: { id: 'ASC' } }),
    ]);

    const intents = orders.length > 0
      ? await this.paymentIntents.findBy({ orderId: In(orders.map((order) => order.id)) })
      : [];
    const intentByOrderId = new Map(intents.map((intent) => [intent.orderId, intent]));

    return {
      metrics,
      orders: orders.map((order): AdminOrderDto => ({
        id: order.id,
        orderNumber: order.orderNumber,
        status: order.status,
        paymentStatus: paymentStatusFromIntent(intentByOrderId.get(order.id) ?? null, order.paymentStatus),
        recipientName: order.recipientName,
        phone: order.phone,
        totalToman: order.totalToman,
        createdAt: order.createdAt.toISOString(),
        carrier: order.carrier,
        trackingCode: order.trackingCode,
        shippedAt: order.shippedAt?.toISOString() ?? null,
      })),
      products: products.map((product): AdminProductDto => ({
        mainImage: product.images?.[0] ?? null,
        id: product.id,
        sku: product.sku,
        title: product.title,
        priceToman: product.priceToman,
        stock: product.stock,
        reservedStock: product.reservedStock,
        availableStock: Math.max(0, product.stock - product.reservedStock),
        published: product.published,
        categoryLabel: product.categoryLabel,
      })),
    };
  }

  async listProducts(input: AdminListQueryDto) {
    if (!['all', 'published', 'draft', 'low', 'out'].includes(input.status)) throw new BadRequestException('فیلتر محصول معتبر نیست.');
    const query = this.products.createQueryBuilder('product').where('product.parentProductId IS NULL');
    const term = input.q.trim();
    if (term) query.andWhere(new Brackets((qb) => qb.where('strpos(lower(product.title), lower(:term)) > 0').orWhere('strpos(lower(product.sku), lower(:term)) > 0').orWhere('strpos(lower(product.categoryLabel), lower(:term)) > 0')), { term });
    if (input.status === 'published') query.andWhere('product.published = true');
    if (input.status === 'draft') query.andWhere('product.published = false');
    if (input.status === 'low') query.andWhere('(product.stock - product.reservedStock) BETWEEN 1 AND 5');
    if (input.status === 'out') query.andWhere('product.stock - product.reservedStock <= 0');
    const sort = { newest: ['product.id', 'DESC'], oldest: ['product.id', 'ASC'], price_asc: ['product.priceToman', 'ASC'], price_desc: ['product.priceToman', 'DESC'], stock_asc: ['product.stock - product.reservedStock', 'ASC'] } as const;
    const [field, direction] = sort[input.sort as keyof typeof sort];
    const [rows, total] = await query.orderBy(field, direction).addOrderBy('product.id', direction).skip((input.page - 1) * 20).take(20).getManyAndCount();
    return { items: rows.map((product) => ({ id: product.id, title: product.title, sku: product.sku, mainImage: product.images?.[0] ?? null, priceToman: product.priceToman, stock: product.stock, reservedStock: product.reservedStock, availableStock: Math.max(0, product.stock - product.reservedStock), published: product.published, categoryLabel: product.categoryLabel, updatedAt: product.updatedAt.toISOString() })), total, page: input.page, pageSize: 20 };
  }

  async listOrders(input: AdminListQueryDto) {
    if (['published', 'draft', 'low', 'out'].includes(input.status) || !['newest', 'oldest'].includes(input.sort)) throw new BadRequestException('فیلتر سفارش معتبر نیست.');
    const query = this.orders.createQueryBuilder('orders');
    const term = input.q.trim().replace(/[۰-۹]/g, (digit) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit)));
    if (term) query.andWhere(new Brackets((qb) => qb.where('strpos(lower(orders.orderNumber), lower(:term)) > 0').orWhere('strpos(lower(orders.recipientName), lower(:term)) > 0').orWhere('strpos(orders.phone, :term) > 0')), { term });
    if (input.status !== 'all') query.andWhere('orders.status = :status', { status: input.status });
    const direction = input.sort === 'oldest' ? 'ASC' : 'DESC';
    const [rows, total] = await query.orderBy('orders.createdAt', direction).addOrderBy('orders.id', direction).skip((input.page - 1) * 20).take(20).getManyAndCount();
    const intents = rows.length ? await this.paymentIntents.findBy({ orderId: In(rows.map((order) => order.id)) }) : [];
    const map = new Map(intents.map((intent) => [intent.orderId, intent]));
    return { items: rows.map((order) => ({ id: order.id, orderNumber: order.orderNumber, status: order.status, paymentStatus: paymentStatusFromIntent(map.get(order.id) ?? null, order.paymentStatus), recipientName: order.recipientName, phone: order.phone, totalToman: order.totalToman, createdAt: order.createdAt.toISOString(), carrier: order.carrier, trackingCode: order.trackingCode, shippedAt: order.shippedAt?.toISOString() ?? null })), total, page: input.page, pageSize: 20 };
  }

  async orderDetails(id: string) {
    const order = await this.orders.findOne({ where: { id }, relations: { items: true } });
    if (!order) throw new NotFoundException('سفارش پیدا نشد.');
    return { id: order.id, orderNumber: order.orderNumber, province: order.province, city: order.city, address: order.address, postalCode: order.postalCode, unit: order.unit, shippingMethod: order.shippingMethod, subtotalToman: order.subtotalToman, shippingToman: order.shippingToman, discountToman: order.discountToman, totalToman: order.totalToman, items: order.items.map((item) => ({ id: item.id, title: item.title, sku: item.sku, quantity: item.quantity, unitPriceToman: item.unitPriceToman })) };
  }

  async getPaymentAttempts(): Promise<AdminPaymentListDto> {
    const rows = await this.payments
      .createQueryBuilder('payment')
      .innerJoin(Order, 'orders', '"orders"."id" = "payment"."order_id"')
      .select('"payment"."id"', 'id')
      .addSelect('"orders"."order_number"', 'orderNumber')
      .addSelect('"payment"."attempt_number"', 'attemptNumber')
      .addSelect('"payment"."provider"', 'provider')
      .addSelect('"payment"."amount_rial"', 'amountRial')
      .addSelect('"payment"."status"', 'status')
      .addSelect('"payment"."reference_number"', 'referenceNumber')
      .addSelect('"payment"."rrn"', 'rrn')
      .addSelect('"payment"."trace_number"', 'traceNumber')
      .addSelect('"payment"."error_code"', 'errorCode')
      .addSelect('"payment"."error_message"', 'errorMessage')
      .addSelect('"payment"."created_at"', 'createdAt')
      .addSelect('"payment"."paid_at"', 'paidAt')
      .orderBy('"payment"."created_at"', 'DESC')
      .addOrderBy('"payment"."attempt_number"', 'DESC')
      .limit(200)
      .getRawMany<{
        id: string;
        orderNumber: string;
        attemptNumber: string;
        provider: string;
        amountRial: string;
        status: PaymentAttemptStatus;
        referenceNumber: string | null;
        rrn: string | null;
        traceNumber: string | null;
        errorCode: string | null;
        errorMessage: string | null;
        createdAt: Date | string;
        paidAt: Date | string | null;
      }>();

    return {
      payments: rows.map((row): AdminPaymentAttemptDto => ({
        id: row.id,
        orderNumber: row.orderNumber,
        attemptNumber: Number(row.attemptNumber),
        provider: row.provider,
        amountRial: row.amountRial,
        status: row.status,
        referenceNumber: row.referenceNumber,
        rrn: row.rrn,
        traceNumber: row.traceNumber,
        errorCode: row.errorCode,
        errorMessage: row.errorMessage,
        createdAt: new Date(row.createdAt).toISOString(),
        paidAt: row.paidAt ? new Date(row.paidAt).toISOString() : null,
      })),
    };
  }

  private async getMetrics(): Promise<AdminMetricsDto> {
    const [orderRow, paymentRow, returnRow, productRow] = await Promise.all([
      this.orders
        .createQueryBuilder('orders')
        .select('COUNT(*)', 'totalOrders')
        .addSelect(
          `COALESCE(SUM(CASE WHEN "orders"."paid_at" IS NOT NULL AND "orders"."payment_status" <> 'refunded' THEN "orders"."total_toman" ELSE 0 END), 0)`,
          'paidRevenueToman',
        )
        .addSelect(
          `COUNT(*) FILTER (WHERE "orders"."status" = 'pending_payment')`,
          'pendingPaymentOrders',
        )
        .addSelect(
          `COUNT(*) FILTER (WHERE "orders"."status" = 'processing')`,
          'processingOrders',
        )
        .addSelect(
          `COUNT(*) FILTER (WHERE "orders"."status" = 'shipped')`,
          'shippedOrders',
        )
        .getRawOne<OrderAggregateRow>(),
      this.payments
        .createQueryBuilder('payment')
        .select(
          `COUNT(*) FILTER (WHERE "payment"."status" = :failedStatus)`,
          'failedPayments',
        )
        .setParameter('failedStatus', PaymentAttemptStatus.FAILED)
        .getRawOne<{ failedPayments: string }>(),
      this.returns
        .createQueryBuilder('return_request')
        .select('COUNT(*)', 'openReturns')
        .where('"return_request"."status" IN (:...statuses)', {
          statuses: [...OPEN_RETURN_STATUSES],
        })
        .getRawOne<{ openReturns: string }>(),
      this.products
        .createQueryBuilder('product')
        .select('COUNT(*)', 'lowStockProducts')
        .where(
          '("product"."stock" - "product"."reserved_stock") <= :threshold',
          { threshold: LOW_STOCK_THRESHOLD },
        )
        .getRawOne<{ lowStockProducts: string }>(),
    ]);

    return {
      totalOrders: Number(orderRow?.totalOrders ?? 0),
      paidRevenueToman: orderRow?.paidRevenueToman ?? '0',
      pendingPaymentOrders: Number(orderRow?.pendingPaymentOrders ?? 0),
      processingOrders: Number(orderRow?.processingOrders ?? 0),
      shippedOrders: Number(orderRow?.shippedOrders ?? 0),
      failedPayments: Number(paymentRow?.failedPayments ?? 0),
      openReturns: Number(returnRow?.openReturns ?? 0),
      lowStockProducts: Number(productRow?.lowStockProducts ?? 0),
    };
  }
}
