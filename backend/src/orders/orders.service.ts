import { randomUUID } from 'node:crypto';
import { ConflictException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, In, Repository } from 'typeorm';
import { AuditService } from '../audit/audit.service';
import { InventoryReservationStatus } from '../common/enums/inventory-reservation-status.enum';
import type { RequestTrace } from '../common/logging/request-context';
import { OrderPaymentStatus } from '../common/enums/payment-status.enum';
import { PaymentIntentStatus } from '../common/enums/payment-intent-status.enum';
import { OrderStatus } from '../common/enums/order-status.enum';
import {
  AuditLog,
  CheckoutIdempotencyRecord,
  CheckoutQuoteRecord,
  Order,
  OrderItem,
  PaymentIntent,
  PaymentTransaction,
  SiteSetting,
} from '../entities/entities';
import { ReturnManagementService } from '../returns/return-management.service';
import {
  CHECKOUT_CANONICAL_VERSION,
  canonicalizeCheckoutPayload,
  canonicalizeItems,
  checkoutQuoteRequestHash,
  checkoutRequestHash,
  hashCanonicalValue,
  normalizeCoupon,
} from './checkout-canonical';
import {
  CouponReservationService,
  type CouponQuote,
} from './coupon-reservation.service';
import {
  CancelForRecheckoutResponseDto,
  CheckoutQuoteDto,
  CheckoutQuoteRequestDto,
  CheckoutResponseDto,
  QuoteChangeDto,
  CouponValidationResponseDto,
  CreateCheckoutDto,
} from './dto/checkout.dto';
import {
  ShippingMethodId,
  ShippingMethodsResponseDto,
} from './dto/shipping-method.dto';
import {
  LatestPaymentAttemptDto,
  OrderDetailDto,
  OrderListItemDto,
  OrderPaymentStatusDto,
} from './dto/order-response.dto';
import {
  InventoryReservationService,
  PricedCheckoutLine,
} from './inventory-reservation.service';
import { OrderLifecycleService } from './order-lifecycle.service';
import { CheckoutQuoteService, type CheckoutQuoteIdentity } from './checkout-quote.service';
import { paymentStatusFromIntent } from '../payments/payment-intent.service';

const SHIPPING_SETTING_KEYS = [
  'shipping_post_toman',
  'shipping_tipax_toman',
  'shipping_post_enabled',
  'shipping_tipax_enabled',
  'free_shipping_threshold_toman',
  'checkout_reservation_minutes',
] as const;
const CHECKOUT_TRANSACTION_ATTEMPTS = 3;

export function isRetryableCheckoutTransactionError(error: unknown): boolean {
  return ['40P01', '40001'].includes(postgresErrorCode(error) ?? '');
}

function postgresErrorCode(error: unknown): string | undefined {
  if (!error || typeof error !== 'object') return undefined;
  const direct = (error as { code?: unknown }).code;
  if (typeof direct === 'string') return direct;
  const driver = (error as { driverError?: { code?: unknown } }).driverError;
  return typeof driver?.code === 'string' ? driver.code : undefined;
}

interface ShippingConfig {
  postToman: number;
  tipaxToman: number;
  postEnabled: boolean;
  tipaxEnabled: boolean;
  freeThresholdToman: number;
  reservationMinutes: number;
  catalogUpdatedAt: Date;
}

interface CheckoutTotals {
  subtotalToman: number;
  shippingToman: number;
  discountToman: number;
  totalToman: number;
}

interface QuoteRequestSnapshot {
  canonicalVersion: number;
  items: Array<{ productId: number; quantity: number }>;
  shippingMethod: ShippingMethodId;
  couponCode: string | null;
}

interface BuiltQuote {
  quote: CheckoutQuoteDto;
  requestHash: string;
  requestSnapshot: QuoteRequestSnapshot;
  lines: PricedCheckoutLine[];
  shipping: ShippingConfig;
  coupon: CouponQuote | null;
  totals: CheckoutTotals;
}

type CheckoutTransactionOutcome =
  | { kind: 'success'; response: CheckoutResponseDto }
  | {
      kind: 'conflict';
      code: 'QUOTE_CHANGED' | 'QUOTE_EXPIRED';
      currentQuote: CheckoutQuoteDto;
      changes: QuoteChangeDto[];
    };

@Injectable()
export class OrdersService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly inventory: InventoryReservationService,
    private readonly couponReservations: CouponReservationService,
    @InjectRepository(Order) private readonly orders: Repository<Order>,
    @InjectRepository(PaymentTransaction)
    private readonly paymentTransactions: Repository<PaymentTransaction>,
    private readonly returns: ReturnManagementService,
    private readonly lifecycle: OrderLifecycleService = {
      cancelForRecheckout: async () => {
        throw new Error('OrderLifecycleService is required.');
      },
    } as unknown as OrderLifecycleService,
    private readonly audit: AuditService = {
      record: async () => undefined,
    } as unknown as AuditService,
    @Optional() private readonly quoteLifecycle?: CheckoutQuoteService,
    @Optional() @InjectRepository(PaymentIntent)
    private readonly paymentIntents?: Repository<PaymentIntent>,
  ) {}

  async getShippingMethods(): Promise<ShippingMethodsResponseDto> {
    const config = await this.loadShippingConfig(this.dataSource.manager);
    return {
      methods: [
        {
          id: 'post',
          label: 'پست پیشتاز',
          priceToman: config.postToman,
          enabled: config.postEnabled,
          estimatedDaysMin: 3,
          estimatedDaysMax: 7,
        },
        {
          id: 'tipax',
          label: 'تیپاکس',
          priceToman: config.tipaxToman,
          enabled: config.tipaxEnabled,
          estimatedDaysMin: 1,
          estimatedDaysMax: 3,
        },
      ],
    };
  }

  async quote(
    input: CheckoutQuoteRequestDto,
    identity: CheckoutQuoteIdentity = {},
  ): Promise<CheckoutQuoteDto> {
    return this.dataSource.transaction(async (manager) => {
      const now = new Date();
      const built = await this.buildQuote(manager, input, false, now);
      const reusable = await this.quoteLifecycle?.findReusable(
        manager,
        built.requestHash,
        identity,
        now,
      );
      if (reusable && reusable.quoteHash === built.quote.quoteHash) {
        return reusable;
      }
      await this.persistQuote(manager, built, identity, now);
      return built.quote;
    });
  }

  async validateCoupon(
    code: string,
    subtotalToman: number,
  ): Promise<CouponValidationResponseDto> {
    return this.couponReservations.calculate(
      this.dataSource.manager,
      code,
      subtotalToman,
      false,
    );
  }

  async checkout(
    userId: string,
    input: CreateCheckoutDto,
    requestTrace: RequestTrace = { requestId: 'internal' },
  ): Promise<CheckoutResponseDto> {
    const canonicalPayload = canonicalizeCheckoutPayload(userId, input);
    const requestHash = checkoutRequestHash(canonicalPayload);

    for (let attempt = 1; attempt <= CHECKOUT_TRANSACTION_ATTEMPTS; attempt += 1) {
      try {
        const outcome = await this.runCheckoutTransaction<CheckoutTransactionOutcome>(async (manager) => {
            const replay = await manager
              .getRepository(CheckoutIdempotencyRecord)
              .findOneBy({
                userId,
                idempotencyKey: input.idempotencyKey,
              });
            if (replay) {
              return {
                kind: 'success',
                response: this.assertAndReadReplay(replay, requestHash),
              };
            }

            const idempotencyRepository = manager.getRepository(
              CheckoutIdempotencyRecord,
            );
            const idempotency = await idempotencyRepository.save(
              idempotencyRepository.create({
                userId,
                idempotencyKey: input.idempotencyKey,
                canonicalVersion: CHECKOUT_CANONICAL_VERSION,
                requestHash,
                orderId: null,
                statusCode: null,
                responseSnapshot: null,
              }),
            );

            const now = new Date();
            const built = await this.buildQuote(
              manager,
              {
                items: canonicalPayload.items,
                shippingMethod: canonicalPayload.shippingMethod,
                ...(canonicalPayload.couponCode
                  ? { couponCode: canonicalPayload.couponCode }
                  : {}),
              },
              true,
              now,
            );
            const acceptedQuote = await manager
              .getRepository(CheckoutQuoteRecord)
              .findOne({
                where: { id: canonicalPayload.acceptedQuoteId },
                lock: { mode: 'pessimistic_read' },
              });
            const quoteExpired = Boolean(
              acceptedQuote && acceptedQuote.expiresAt.getTime() <= now.getTime(),
            );
            const quoteChanged =
              !acceptedQuote ||
              acceptedQuote.quoteHash !== canonicalPayload.acceptedQuoteHash ||
              acceptedQuote.canonicalVersion !== CHECKOUT_CANONICAL_VERSION ||
              acceptedQuote.requestHash !== built.requestHash ||
              built.quote.quoteHash !== canonicalPayload.acceptedQuoteHash;
            if (quoteExpired || quoteChanged) {
              await idempotencyRepository.remove(idempotency);
              await this.persistQuote(manager, built);
              return {
                kind: 'conflict',
                code: quoteExpired ? 'QUOTE_EXPIRED' : 'QUOTE_CHANGED',
                currentQuote: built.quote,
                changes: this.describeQuoteChanges(
                  acceptedQuote?.responseSnapshot,
                  built.quote,
                ),
              };
            }

            const { lines, shipping: shippingConfig, coupon, totals } = built;
            const expiresAt = new Date(
              now.getTime() + shippingConfig.reservationMinutes * 60_000,
            );
            const identifiers = this.makeOrderIdentifiers();
            const recipient = canonicalPayload.recipient;
            const address = canonicalPayload.address;

            const orderRepository = manager.getRepository(Order);
            const order = await orderRepository.save(
              orderRepository.create({
                orderNumber: identifiers.orderNumber,
                gatewayOrderId: identifiers.gatewayOrderId,
                userId,
                status: OrderStatus.PENDING_PAYMENT,
                paymentResolutionRequiredAt: null,
                nextPaymentResolutionAt: null,
                reservationReleaseBlockedAt: null,
                reservationReleaseBlockReason: null,
                paymentStatus: OrderPaymentStatus.PENDING,
                paymentMethod: 'online',
                paymentProvider: canonicalPayload.paymentProvider,
                subtotalToman: String(totals.subtotalToman),
                shippingToman: String(totals.shippingToman),
                discountToman: String(totals.discountToman),
                couponCode: coupon?.code ?? null,
                couponTitle: coupon?.title ?? null,
                totalToman: String(totals.totalToman),
                amountRial: String(BigInt(totals.totalToman) * 10n),
                recipientName: `${recipient.firstName} ${recipient.lastName}`.trim(),
                recipientFirstName: recipient.firstName,
                recipientLastName: recipient.lastName,
                phone: recipient.phone,
                email: recipient.email,
                province: address.province,
                city: address.city,
                address: address.address,
                postalCode: address.postalCode,
                unit: address.unit,
                shippingMethod: canonicalPayload.shippingMethod,
                carrier: null,
                trackingCode: null,
                inventoryReservationStatus:
                  InventoryReservationStatus.RESERVED,
                reservationExpiresAt: expiresAt,
                reservationCommittedAt: null,
                reservationReleasedAt: null,
                checkoutIdempotencyKey: input.idempotencyKey,
                checkoutRequestHash: requestHash,
                checkoutCanonicalVersion: CHECKOUT_CANONICAL_VERSION,
                acceptedQuoteId: canonicalPayload.acceptedQuoteId,
                acceptedQuoteHash: canonicalPayload.acceptedQuoteHash,
                paidAt: null,
                canceledAt: null,
                expiredAt: null,
              }),
            );

            // The intent is part of the immutable checkout contract. Creating it
            // in this transaction guarantees exactly one intent per order even if
            // the client never reaches the payment-start endpoint.
            if (manager.connection?.hasMetadata(PaymentIntent)) {
              const intentRepository = manager.getRepository(PaymentIntent);
              await intentRepository.save(intentRepository.create({
                orderId: order.id,
                provider: canonicalPayload.paymentProvider,
                status: PaymentIntentStatus.REQUIRES_PAYMENT,
                amountRial: order.amountRial,
                succeededAttemptId: null,
                lastErrorCode: null,
                lastErrorMessage: null,
                succeededAt: null,
                canceledAt: null,
                expiredAt: null,
                reversedAt: null,
              }));
            }

            const trace = {
              ...requestTrace,
              userId,
              orderId: order.id,
              orderNumber: order.orderNumber,
              provider: canonicalPayload.paymentProvider,
            };
            const savedItems = await this.saveOrderItems(
              manager,
              order.id,
              lines,
            );
            await this.inventory.reserve(
              manager,
              order,
              lines,
              now,
              expiresAt,
            );
            if (coupon) {
              await this.couponReservations.reserve(
                manager,
                coupon,
                order.id,
                userId,
                expiresAt,
              );
            }

            const response = this.toCheckoutResponse(order, savedItems);
            idempotency.orderId = order.id;
            idempotency.statusCode = 201;
            idempotency.responseSnapshot = response;
            await idempotencyRepository.save(idempotency);

            await this.audit.record(
              {
                action: 'checkout.created',
                entityType: 'checkout',
                entityId: order.id,
                actorUserId: userId,
                trace,
                details: {
                  totalToman: totals.totalToman,
                  checkoutRequestHash: requestHash,
                  acceptedQuoteId: canonicalPayload.acceptedQuoteId,
                  acceptedQuoteHash: canonicalPayload.acceptedQuoteHash,
                },
              },
              manager,
            );
            await this.audit.record(
              {
                action: 'inventory.reserved',
                entityType: 'inventory',
                entityId: order.id,
                actorUserId: userId,
                trace,
              },
              manager,
            );
            if (coupon) {
              await this.audit.record(
                {
                  action: 'coupon.reserved',
                  entityType: 'coupon',
                  entityId: order.id,
                  actorUserId: userId,
                  trace,
                  details: { couponCode: coupon.code },
                },
                manager,
              );
            }
            const auditRepository = manager.getRepository(AuditLog);
            await auditRepository.save(
              auditRepository.create({
                actorUserId: userId,
                action: 'order.created',
                entityType: 'order',
                entityId: order.id,
                details: {
                  orderNumber: order.orderNumber,
                  totalToman: totals.totalToman,
                  checkoutRequestHash: requestHash,
                },
              }),
            );
            return { kind: 'success', response };
        });
        if (outcome.kind === 'conflict') {
          const message =
            outcome.code === 'QUOTE_EXPIRED'
              ? 'مهلت Quote به پایان رسیده است.'
              : 'قیمت، موجودی یا شرایط سفارش تغییر کرده است.';
          throw new ConflictException({
            code: outcome.code,
            message,
            error: message,
            currentQuote: outcome.currentQuote,
            changes: outcome.changes,
          });
        }
        return outcome.response;
      } catch (error: unknown) {
        if (this.isUniqueViolation(error)) {
          const replay = await this.findIdempotencyRecord(
            userId,
            input.idempotencyKey,
          );
          if (replay) {
            const response = this.assertAndReadReplay(replay, requestHash);
            await this.recordReplayAudit(userId, response, input, requestTrace);
            return response;
          }
        }
        if (
          isRetryableCheckoutTransactionError(error) &&
          attempt < CHECKOUT_TRANSACTION_ATTEMPTS
        ) {
          await this.jitter(attempt);
          continue;
        }
        throw error;
      }
    }
    throw new Error('Checkout retry loop exhausted unexpectedly.');
  }

  async cancelForRecheckout(
    userId: string,
    orderId: string,
    requestTrace: RequestTrace,
  ): Promise<CancelForRecheckoutResponseDto> {
    const order = await this.lifecycle.cancelForRecheckout(
      orderId,
      userId,
      requestTrace,
    );
    return {
      orderId: order.id,
      orderNumber: order.orderNumber,
      status: order.status,
      releasedAt: order.reservationReleasedAt!.toISOString(),
    };
  }

  async getCheckoutSnapshot(
    userId: string,
    orderNumber: string,
  ): Promise<CheckoutResponseDto> {
    const order = await this.orders.findOne({
      where: { userId, orderNumber },
      relations: { items: true },
    });
    if (!order) {
      throw new NotFoundException({ code: 'NOT_FOUND', error: 'سفارش پیدا نشد.' });
    }
    const idempotency = await this.dataSource
      .getRepository(CheckoutIdempotencyRecord)
      .findOneBy({ orderId: order.id });
    if (
      idempotency?.responseSnapshot &&
      this.isCompleteCheckoutSnapshot(idempotency.responseSnapshot)
    ) {
      return idempotency.responseSnapshot as CheckoutResponseDto;
    }
    return this.toCheckoutResponse(order, order.items);
  }

  async listOrders(userId: string, limit = 50): Promise<OrderListItemDto[]> {
    const orders = await this.orders.find({
      where: { userId },
      order: { createdAt: 'DESC' },
      take: Math.min(Math.max(limit, 1), 100),
    });
    const orderIds = orders.map((order) => order.id);
    const latestPayments = await this.loadLatestPayments(orderIds);
    const intents = await this.loadPaymentIntents(orderIds);
    return orders.map((order) =>
      this.toListItem(
        order,
        latestPayments.get(order.id) ?? null,
        intents.get(order.id) ?? null,
      ),
    );
  }

  async getOrder(userId: string, orderNumber: string): Promise<OrderDetailDto> {
    const order = await this.orders.findOne({
      where: { userId, orderNumber },
      relations: { items: true },
    });
    if (!order) {
      throw new NotFoundException({ code: 'NOT_FOUND', error: 'سفارش پیدا نشد.' });
    }
    const latestPayment = await this.findLatestPayment(order.id);
    const intent = await this.findPaymentIntent(order.id);
    const returnRequest = await this.returns.findForCustomer(userId, order.id);
    return {
      ...this.toListItem(order, latestPayment, intent),
      subtotalToman: order.subtotalToman,
      shippingToman: order.shippingToman,
      discountToman: order.discountToman,
      recipientName: order.recipientName,
      phone: order.phone,
      province: order.province,
      city: order.city,
      address: order.address,
      postalCode: order.postalCode,
      unit: order.unit,
      carrier: order.carrier,
      trackingCode: order.trackingCode,
      returnRequest,
      checkoutRequestHash: order.checkoutRequestHash,
      items: [...order.items]
        .sort((a, b) => a.productId - b.productId)
        .map((item) => ({
          productId: item.productId,
          sku: item.sku,
          title: item.title,
          quantity: item.quantity,
          unitPriceToman: item.unitPriceToman,
          lineTotalToman: item.lineTotalToman,
        })),
    };
  }

  async getPaymentStatus(
    userId: string,
    orderNumber: string,
  ): Promise<OrderPaymentStatusDto> {
    const order = await this.orders.findOneBy({ userId, orderNumber });
    if (!order) {
      throw new NotFoundException({ code: 'NOT_FOUND', error: 'سفارش پیدا نشد.' });
    }
    const intent = await this.findPaymentIntent(order.id);
    return {
      orderId: order.id,
      orderNumber: order.orderNumber,
      orderStatus: order.status,
      paymentStatus: paymentStatusFromIntent(intent, order.paymentStatus),
      latestPayment: this.toLatestPayment(await this.findLatestPayment(order.id)),
    };
  }

  private async buildQuote(
    manager: EntityManager,
    input: CheckoutQuoteRequestDto,
    lockResources: boolean,
    now: Date,
  ): Promise<BuiltQuote> {
    const requestSnapshot: QuoteRequestSnapshot = {
      canonicalVersion: CHECKOUT_CANONICAL_VERSION,
      items: canonicalizeItems(input.items),
      shippingMethod: input.shippingMethod,
      couponCode: normalizeCoupon(input.couponCode),
    };
    const lines = await this.inventory.loadPricedLines(
      manager,
      requestSnapshot.items,
      lockResources,
    );
    const subtotalToman = lines.reduce(
      (sum, line) => sum + line.lineTotalToman,
      0,
    );
    const shipping = await this.loadShippingConfig(manager);
    this.assertShippingMethodEnabled(input.shippingMethod, shipping);
    const coupon = requestSnapshot.couponCode
      ? await this.couponReservations.calculate(
          manager,
          requestSnapshot.couponCode,
          subtotalToman,
          lockResources,
        )
      : null;
    const totals = this.priceTotals(
      subtotalToman,
      this.calculateShipping(input.shippingMethod, subtotalToman, shipping),
      coupon?.discountToman ?? 0,
    );
    const expiresAt = new Date(
      now.getTime() +
        (this.quoteLifecycle?.ttlSeconds() ?? shipping.reservationMinutes * 60) *
          1_000,
    );
    const catalogUpdatedAt = this.latestDate([
      shipping.catalogUpdatedAt,
      ...lines.map((line) => line.product.updatedAt),
      coupon?.updatedAt,
    ]);
    const quoteItems = lines.map((line) => ({
      productId: line.product.id,
      sku: line.product.sku,
      title: line.product.title,
      quantity: line.quantity,
      unitPriceToman: line.product.priceToman,
      lineTotalToman: line.lineTotalToman,
      availableStock: line.product.stock - line.product.reservedStock,
    }));
    const quoteCoupon = coupon
      ? {
          code: coupon.code,
          title: coupon.title,
          discountToman: coupon.discountToman,
        }
      : null;
    // Keep version-1 Quote digests compatible with active quotes created
    // before explicit version metadata was added.
    const requestHash = checkoutQuoteRequestHash(requestSnapshot);
    const quoteHash = hashCanonicalValue({
      requestHash,
      items: quoteItems,
      shippingMethod: input.shippingMethod,
      coupon: quoteCoupon,
      ...totals,
      catalogUpdatedAt: catalogUpdatedAt.toISOString(),
    });
    return {
      requestHash,
      requestSnapshot,
      lines,
      shipping,
      coupon,
      totals,
      quote: {
        canonicalVersion: CHECKOUT_CANONICAL_VERSION,
        quoteId: randomUUID(),
        quoteHash,
        catalogUpdatedAt: catalogUpdatedAt.toISOString(),
        expiresAt: expiresAt.toISOString(),
        items: quoteItems,
        coupon: quoteCoupon,
        ...totals,
        amountRial: String(BigInt(totals.totalToman) * 10n),
      },
    };
  }

  private async persistQuote(
    manager: EntityManager,
    built: BuiltQuote,
    identity: CheckoutQuoteIdentity = {},
    now = new Date(),
  ): Promise<void> {
    if (this.quoteLifecycle) {
      await this.quoteLifecycle.persist(manager, built, identity, now);
      return;
    }
    const repository = manager.getRepository(CheckoutQuoteRecord);
    await repository.save(
      repository.create({
        id: built.quote.quoteId,
        canonicalVersion: CHECKOUT_CANONICAL_VERSION,
        quoteHash: built.quote.quoteHash,
        requestHash: built.requestHash,
        userId: identity.userId ?? null,
        sessionIdentifier: identity.sessionIdentifier ?? null,
        requestSnapshot: built.requestSnapshot,
        responseSnapshot: built.quote,
        expiresAt: new Date(built.quote.expiresAt),
      }),
    );
  }

  private describeQuoteChanges(
    acceptedValue: unknown,
    current: CheckoutQuoteDto,
  ): QuoteChangeDto[] {
    if (!this.isCheckoutQuoteSnapshot(acceptedValue)) {
      return [{ type: 'quote_replaced' }];
    }
    const accepted = acceptedValue;
    const changes: QuoteChangeDto[] = [];
    const oldItems = new Map(accepted.items.map((item) => [item.productId, item]));
    const newItems = new Map(current.items.map((item) => [item.productId, item]));
    for (const productId of new Set([...oldItems.keys(), ...newItems.keys()])) {
      const oldItem = oldItems.get(productId);
      const newItem = newItems.get(productId);
      if (!oldItem || !newItem || oldItem.quantity !== newItem.quantity) {
        changes.push({ type: 'items_changed', productId });
        continue;
      }
      if (oldItem.unitPriceToman !== newItem.unitPriceToman) {
        changes.push({ type: 'price_changed', productId });
      }
      if (oldItem.availableStock !== newItem.availableStock) {
        changes.push({ type: 'stock_changed', productId });
      }
    }
    if (accepted.shippingToman !== current.shippingToman) {
      changes.push({ type: 'shipping_changed' });
    }
    if (
      accepted.coupon?.code !== current.coupon?.code ||
      accepted.discountToman !== current.discountToman
    ) {
      changes.push({ type: 'coupon_changed' });
    }
    if (changes.length === 0 && accepted.quoteHash !== current.quoteHash) {
      changes.push({ type: 'catalog_changed' });
    }
    return changes;
  }

  private isCheckoutQuoteSnapshot(value: unknown): value is CheckoutQuoteDto {
    if (!value || typeof value !== 'object') return false;
    const quote = value as Partial<CheckoutQuoteDto>;
    return (
      typeof quote.quoteId === 'string' &&
      typeof quote.quoteHash === 'string' &&
      Array.isArray(quote.items) &&
      typeof quote.shippingToman === 'number' &&
      typeof quote.discountToman === 'number'
    );
  }

  private async saveOrderItems(
    manager: EntityManager,
    orderId: string,
    lines: ReadonlyArray<PricedCheckoutLine>,
  ): Promise<OrderItem[]> {
    if (typeof manager.query === 'function') {
      await manager.query(
        `SELECT set_config('app.commerce_snapshot_mutation_mode', 'checkout_create', true)`,
      );
    }
    const repository = manager.getRepository(OrderItem);
    return repository.save(
      lines.map((line) =>
        repository.create({
          orderId,
          productId: line.product.id,
          sku: line.product.sku,
          title: line.product.title,
          quantity: line.quantity,
          unitPriceToman: String(line.product.priceToman),
          lineTotalToman: String(line.lineTotalToman),
        }),
      ),
    );
  }

  private async loadShippingConfig(manager: EntityManager): Promise<ShippingConfig> {
    const rows = await manager.getRepository(SiteSetting).find({
      where: { key: In([...SHIPPING_SETTING_KEYS]) },
    });
    const values = new Map(rows.map((row) => [row.key, row.value]));
    return {
      postToman: this.parseSetting(values.get('shipping_post_toman'), 120_000),
      tipaxToman: this.parseSetting(values.get('shipping_tipax_toman'), 165_000),
      postEnabled: this.parseBooleanSetting(
        values.get('shipping_post_enabled'),
        true,
      ),
      tipaxEnabled: this.parseBooleanSetting(
        values.get('shipping_tipax_enabled'),
        true,
      ),
      freeThresholdToman: this.parseSetting(
        values.get('free_shipping_threshold_toman'),
        2_000_000,
      ),
      reservationMinutes: this.parseSetting(
        values.get('checkout_reservation_minutes'),
        20,
      ),
      catalogUpdatedAt: this.latestDate(rows.map((row) => row.updatedAt)),
    };
  }

  private calculateShipping(
    method: ShippingMethodId,
    subtotalToman: number,
    config: ShippingConfig,
  ): number {
    if (method === 'tipax') return config.tipaxToman;
    return subtotalToman >= config.freeThresholdToman ? 0 : config.postToman;
  }

  private assertShippingMethodEnabled(
    method: ShippingMethodId,
    config: ShippingConfig,
  ): void {
    const enabled = method === 'post' ? config.postEnabled : config.tipaxEnabled;
    if (!enabled) {
      throw new ConflictException({
        code: 'SHIPPING_METHOD_UNAVAILABLE',
        error: 'روش ارسال انتخاب‌شده در حال حاضر فعال نیست.',
      });
    }
  }

  private priceTotals(
    subtotalToman: number,
    shippingToman: number,
    discountToman: number,
  ): CheckoutTotals {
    return {
      subtotalToman,
      shippingToman,
      discountToman,
      totalToman: Math.max(0, subtotalToman + shippingToman - discountToman),
    };
  }

  private toCheckoutResponse(
    order: Order,
    items: ReadonlyArray<OrderItem>,
  ): CheckoutResponseDto {
    const totals = {
      subtotalToman: Number(order.subtotalToman),
      shippingToman: Number(order.shippingToman),
      discountToman: Number(order.discountToman),
      totalToman: Number(order.totalToman),
    };
    return {
      checkoutCanonicalVersion: order.checkoutCanonicalVersion ?? CHECKOUT_CANONICAL_VERSION,
      orderId: order.id,
      orderNumber: order.orderNumber,
      status: order.status,
      items: [...items]
        .sort((left, right) => left.productId - right.productId)
        .map((item) => ({
          productId: item.productId,
          sku: item.sku,
          title: item.title,
          quantity: item.quantity,
          unitPriceToman: Number(item.unitPriceToman),
          lineTotalToman: Number(item.lineTotalToman),
        })),
      recipient: {
        firstName: order.recipientFirstName,
        lastName: order.recipientLastName,
        phone: order.phone,
        ...(order.email ? { email: order.email } : {}),
      },
      address: {
        province: order.province,
        city: order.city,
        address: order.address,
        postalCode: order.postalCode,
        unit: order.unit,
      },
      shippingMethod: order.shippingMethod,
      coupon: order.couponCode
        ? {
            code: order.couponCode,
            title: order.couponTitle ?? order.couponCode,
            discountToman: Number(order.discountToman),
          }
        : null,
      ...totals,
      amountRial: order.amountRial,
      reservationExpiresAt: (
        order.reservationExpiresAt ?? order.createdAt
      ).toISOString(),
      checkoutRequestHash: order.checkoutRequestHash,
      quote: totals,
    };
  }

  private assertAndReadReplay(
    record: CheckoutIdempotencyRecord,
    requestHash: string,
  ): CheckoutResponseDto {
    if (record.canonicalVersion !== CHECKOUT_CANONICAL_VERSION) {
      throw new ConflictException({
        code: 'IDEMPOTENCY_CANONICAL_VERSION_UNSUPPORTED',
        error: 'نسخه قرارداد Canonical Checkout برای Replay پشتیبانی نمی‌شود.',
      });
    }
    if (record.requestHash !== requestHash) {
      throw new ConflictException({
        code: 'IDEMPOTENCY_KEY_PAYLOAD_MISMATCH',
        error: 'این Idempotency Key قبلاً با اطلاعات خرید متفاوت استفاده شده است.',
      });
    }
    if (
      record.statusCode === null ||
      record.responseSnapshot === null ||
      record.orderId === null
    ) {
      throw new ConflictException({
        code: 'IDEMPOTENCY_RESULT_INCOMPLETE',
        error: 'نتیجه Checkout قبلی هنوز نهایی نشده است.',
      });
    }
    return record.responseSnapshot as CheckoutResponseDto;
  }

  private isCompleteCheckoutSnapshot(value: unknown): boolean {
    return Boolean(
      value &&
        typeof value === 'object' &&
        'items' in value &&
        'recipient' in value &&
        'address' in value &&
        'checkoutRequestHash' in value,
    );
  }

  private findIdempotencyRecord(
    userId: string,
    idempotencyKey: string,
  ): Promise<CheckoutIdempotencyRecord | null> {
    return this.dataSource.getRepository(CheckoutIdempotencyRecord).findOneBy({
      userId,
      idempotencyKey,
    });
  }

  private async recordReplayAudit(
    userId: string,
    response: CheckoutResponseDto,
    input: CreateCheckoutDto,
    requestTrace: RequestTrace,
  ): Promise<void> {
    await this.audit.record({
      action: 'checkout.idempotent_replay',
      entityType: 'checkout',
      entityId: response.orderId,
      actorUserId: userId,
      trace: {
        ...requestTrace,
        userId,
        orderId: response.orderId,
        orderNumber: response.orderNumber,
      },
      details: { idempotencyKey: input.idempotencyKey },
    });
  }

  private async loadLatestPayments(
    orderIds: string[],
  ): Promise<Map<string, PaymentTransaction>> {
    if (orderIds.length === 0) return new Map();
    const attempts = await this.paymentTransactions
      .createQueryBuilder('payment')
      .distinctOn(['payment.order_id'])
      .where('payment.order_id IN (:...orderIds)', { orderIds })
      .orderBy('payment.order_id', 'ASC')
      .addOrderBy('payment.attempt_number', 'DESC')
      .getMany();
    const latest = new Map<string, PaymentTransaction>();
    for (const attempt of attempts) {
      if (!latest.has(attempt.orderId)) latest.set(attempt.orderId, attempt);
    }
    return latest;
  }

  private async loadPaymentIntents(
    orderIds: string[],
  ): Promise<Map<string, PaymentIntent>> {
    if (!this.paymentIntents || orderIds.length === 0) return new Map();
    const intents = await this.paymentIntents.findBy({ orderId: In(orderIds) });
    return new Map(intents.map((intent) => [intent.orderId, intent]));
  }

  private findPaymentIntent(orderId: string): Promise<PaymentIntent | null> {
    if (!this.paymentIntents) return Promise.resolve(null);
    return this.paymentIntents.findOneBy({ orderId });
  }

  private findLatestPayment(orderId: string): Promise<PaymentTransaction | null> {
    return this.paymentTransactions.findOne({
      where: { orderId },
      order: { attemptNumber: 'DESC' },
    });
  }

  private toListItem(
    order: Order,
    latestPayment: PaymentTransaction | null,
    intent: PaymentIntent | null = null,
  ): OrderListItemDto {
    return {
      orderId: order.id,
      orderNumber: order.orderNumber,
      status: order.status,
      paymentStatus: paymentStatusFromIntent(intent, order.paymentStatus),
      totalToman: order.totalToman,
      createdAt: order.createdAt.toISOString(),
      latestPayment: this.toLatestPayment(latestPayment),
    };
  }

  private toLatestPayment(
    payment: PaymentTransaction | null,
  ): LatestPaymentAttemptDto | null {
    return payment
      ? {
          attemptNumber: payment.attemptNumber,
          provider: payment.provider,
          status: payment.status,
          referenceNumber: payment.referenceNumber,
          errorCode: payment.errorCode,
          errorMessage: payment.errorMessage,
          failedAt: payment.failedAt?.toISOString() ?? null,
          createdAt: payment.createdAt.toISOString(),
        }
      : null;
  }

  private parseSetting(raw: string | undefined, fallback: number): number {
    if (raw === undefined) return fallback;
    const parsed = Number(raw);
    return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : fallback;
  }

  private parseBooleanSetting(
    raw: string | undefined,
    fallback: boolean,
  ): boolean {
    if (raw === undefined) return fallback;
    const normalized = raw.trim().toLowerCase();
    if (['true', '1', 'yes', 'enabled'].includes(normalized)) return true;
    if (['false', '0', 'no', 'disabled'].includes(normalized)) return false;
    return fallback;
  }

  private latestDate(values: Array<Date | null | undefined>): Date {
    const timestamps = values
      .filter((value): value is Date => value instanceof Date)
      .map((value) => value.getTime());
    return new Date(timestamps.length > 0 ? Math.max(...timestamps) : 0);
  }

  private makeOrderIdentifiers(): {
    orderNumber: string;
    gatewayOrderId: string;
  } {
    const id = randomUUID().replaceAll('-', '');
    return {
      orderNumber: `ARV-${id.slice(0, 16).toUpperCase()}`,
      gatewayOrderId: id.slice(0, 24),
    };
  }

  private pgErrorCode(error: unknown): string | undefined {
    return postgresErrorCode(error);
  }

  private runCheckoutTransaction<T>(
    work: (manager: EntityManager) => Promise<T>,
  ): Promise<T> {
    if (this.dataSource.options?.type === 'postgres') {
      return this.dataSource.transaction('SERIALIZABLE', work);
    }
    return this.dataSource.transaction(work);
  }

  private isUniqueViolation(error: unknown): boolean {
    return this.pgErrorCode(error) === '23505';
  }

  private jitter(attempt: number): Promise<void> {
    const delayMs = 10 * attempt + Math.floor(Math.random() * 25);
    return new Promise((resolve) => setTimeout(resolve, delayMs));
  }
}
