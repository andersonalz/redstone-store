import { randomUUID } from 'node:crypto';
import * as bcrypt from 'bcrypt';
import type { DataSource } from 'typeorm';
import { CouponReservationStatus } from '../../src/common/enums/coupon-reservation-status.enum';
import { InventoryReservationStatus } from '../../src/common/enums/inventory-reservation-status.enum';
import { OrderStatus } from '../../src/common/enums/order-status.enum';
import { PaymentAttemptStatus } from '../../src/common/enums/payment-attempt-status.enum';
import { PaymentIntentStatus } from '../../src/common/enums/payment-intent-status.enum';
import { OrderPaymentStatus } from '../../src/common/enums/payment-status.enum';
import {
  Coupon,
  CouponReservation,
  Order,
  OrderItem,
  PaymentTransaction,
  PaymentIntent,
  Product,
  ReturnRequest,
  User,
  UserRole,
} from '../../src/entities/entities';
import type { CreateCheckoutDto } from '../../src/orders/dto/checkout.dto';
import type { OrdersService } from '../../src/orders/orders.service';

let sequence = 0;

export async function seedUser(
  dataSource: DataSource,
  overrides: Partial<User> = {},
): Promise<User> {
  sequence += 1;
  const repository = dataSource.getRepository(User);
  return repository.save(
    repository.create({
      email: `customer-${sequence}@example.test`,
      fullName: `Customer ${sequence}`,
      phone: null,
      passwordHash: await bcrypt.hash('Password123', 4),
      role: UserRole.CUSTOMER,
      status: 'active',
      ...overrides,
    }),
  );
}

export async function seedProduct(
  dataSource: DataSource,
  overrides: Partial<Product> = {},
): Promise<Product> {
  sequence += 1;
  const repository = dataSource.getRepository(Product);
  return repository.save(
    repository.create({
      slug: `integration-product-${sequence}`,
      sku: `INT-${sequence}`,
      title: `Integration Product ${sequence}`,
      subtitle: '',
      category: 'test',
      categoryLabel: 'تست',
      priceToman: 100_000,
      compareAtPriceToman: null,
      rating: 50,
      reviews: 0,
      pieces: 10,
      time: '۳۰ دقیقه',
      minutes: 30,
      difficulty: 'easy',
      age: '۸+',
      badge: null,
      imagePosition: 'center',
      mechanical: false,
      stock: 10,
      reservedStock: 0,
      description: 'Integration test product',
      dimensions: '10x10',
      images: [],
      published: true,
      ...overrides,
    }),
  );
}

export async function seedCoupon(
  dataSource: DataSource,
  overrides: Partial<Coupon> = {},
): Promise<Coupon> {
  sequence += 1;
  const repository = dataSource.getRepository(Coupon);
  return repository.save(
    repository.create({
      code: `SAVE${sequence}`,
      title: 'Integration coupon',
      kind: 'percent',
      value: 10,
      minOrderToman: 0,
      maxDiscountToman: null,
      usageLimit: 1,
      usageCount: 0,
      active: true,
      ...overrides,
    }),
  );
}

export function checkoutInput(
  productId: number,
  overrides: Partial<CreateCheckoutDto> = {},
): CreateCheckoutDto {
  return {
    acceptedQuoteId: '00000000-0000-4000-8000-000000000000',
    acceptedQuoteHash: '0'.repeat(64),
    items: [{ productId, quantity: 1 }],
    shippingMethod: 'post',
    paymentProvider: 'sep',
    recipient: {
      firstName: 'پویا',
      lastName: 'فر',
      phone: '09121234567',
      email: 'customer@example.test',
    },
    address: {
      province: 'تهران',
      city: 'تهران',
      address: 'خیابان اصلی، پلاک ۱۰',
      postalCode: '1234567890',
      unit: '',
    },
    idempotencyKey: randomUUID(),
    ...overrides,
  };
}

export async function quotedCheckoutInput(
  orders: OrdersService,
  productId: number,
  overrides: Partial<CreateCheckoutDto> = {},
): Promise<CreateCheckoutDto> {
  const input = checkoutInput(productId, overrides);
  const quote = await orders.quote({
    items: input.items,
    shippingMethod: input.shippingMethod,
    ...(input.couponCode ? { couponCode: input.couponCode } : {}),
  });
  return {
    ...input,
    acceptedQuoteId: quote.quoteId,
    acceptedQuoteHash: quote.quoteHash,
  };
}

export async function seedOrder(
  dataSource: DataSource,
  user: User,
  overrides: Partial<Order> = {},
): Promise<Order> {
  sequence += 1;
  const repository = dataSource.getRepository(Order);
  const paid =
    overrides.status === OrderStatus.PAID ||
    overrides.status === OrderStatus.PROCESSING ||
    overrides.status === OrderStatus.SHIPPED ||
    overrides.status === OrderStatus.DELIVERED ||
    overrides.status === OrderStatus.REFUND_PENDING ||
    overrides.status === OrderStatus.REFUNDED;
  const now = new Date();
  return repository.save(
    repository.create({
      orderNumber: `ARV-INT-${String(sequence).padStart(6, '0')}`,
      gatewayOrderId: randomUUID(),
      userId: user.id,
      status: paid ? OrderStatus.PAID : OrderStatus.PENDING_PAYMENT,
      paymentStatus: paid
        ? OrderPaymentStatus.PAID
        : OrderPaymentStatus.PENDING,
      paymentMethod: 'online',
      paymentProvider: 'sep',
      subtotalToman: '100000',
      shippingToman: '120000',
      discountToman: '0',
      couponCode: null,
      couponTitle: null,
      totalToman: '220000',
      amountRial: '2200000',
      recipientName: user.fullName,
      recipientFirstName: user.fullName,
      recipientLastName: '',
      phone: user.phone ?? '09121234567',
      email: user.email,
      province: 'تهران',
      city: 'تهران',
      address: 'خیابان اصلی، پلاک ۱۰',
      postalCode: '1234567890',
      unit: '',
      shippingMethod: 'post',
      carrier: null,
      trackingCode: null,
      shippedAt: null,
      inventoryReservationStatus: paid
        ? InventoryReservationStatus.COMMITTED
        : InventoryReservationStatus.RESERVED,
      reservationExpiresAt: new Date(now.getTime() + 20 * 60_000),
      reservationCommittedAt: paid ? now : null,
      reservationReleasedAt: null,
      checkoutIdempotencyKey: randomUUID(),
      checkoutRequestHash: 'a'.repeat(64),
      paidAt: paid ? now : null,
      canceledAt: null,
      expiredAt: null,
      ...overrides,
    }),
  );
}

export async function seedOrderItem(
  dataSource: DataSource,
  order: Order,
  product: Product,
  quantity = 1,
): Promise<OrderItem> {
  const repository = dataSource.getRepository(OrderItem);
  return repository.save(
    repository.create({
      orderId: order.id,
      productId: product.id,
      sku: product.sku,
      title: product.title,
      quantity,
      unitPriceToman: String(product.priceToman),
      lineTotalToman: String(product.priceToman * quantity),
    }),
  );
}

export async function seedPaymentAttempt(
  dataSource: DataSource,
  order: Order,
  overrides: Partial<PaymentTransaction> = {},
): Promise<PaymentTransaction> {
  const intentRepository = dataSource.getRepository(PaymentIntent);
  const intent = await intentRepository.findOneBy({ orderId: order.id }) ??
    await intentRepository.save(intentRepository.create({
      orderId: order.id,
      provider: 'sep',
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
  const repository = dataSource.getRepository(PaymentTransaction);
  return repository.save(
    repository.create({
      intentId: intent.id,
      orderId: order.id,
      attemptNumber: 1,
      provider: 'sep',
      status: PaymentAttemptStatus.FAILED,
      amountRial: order.amountRial,
      terminalId: '15445928',
      merchantOrderNumber: order.orderNumber,
      gatewayToken: null,
      redirectUrl: null,
      tokenExpiresAt: null,
      authority: null,
      referenceNumber: null,
      rrn: null,
      traceNumber: null,
      responseCode: null,
      errorCode: 'INTEGRATION_FAILURE',
      errorMessage: 'Integration failure',
      lastErrorCode: 'INTEGRATION_FAILURE',
      lastErrorMessage: 'Integration failure',
      tokenRequestedAt: null,
      tokenReceivedAt: null,
      redirectedAt: null,
      callbackReceivedAt: null,
      verifyAttemptCount: 0,
      reverseAttemptCount: 0,
      nextRetryAt: null,
      verifiedAt: null,
      finalizedAt: null,
      paidAt: null,
      failedAt: new Date(),
      canceledAt: null,
      gatewayRequest: null,
      gatewayResponse: null,
      callbackPayload: null,
      ...overrides,
    }),
  );
}

export async function seedCouponReservation(
  dataSource: DataSource,
  order: Order,
  coupon: Coupon,
  user: User,
  overrides: Partial<CouponReservation> = {},
): Promise<CouponReservation> {
  const repository = dataSource.getRepository(CouponReservation);
  return repository.save(
    repository.create({
      couponId: coupon.code,
      orderId: order.id,
      userId: user.id,
      status: CouponReservationStatus.RESERVED,
      discountToman: '10000',
      expiresAt: order.reservationExpiresAt!,
      consumedAt: null,
      releasedAt: null,
      ...overrides,
    }),
  );
}

export function exceptionCode(error: unknown): string | undefined {
  if (
    error &&
    typeof error === 'object' &&
    'getResponse' in error &&
    typeof (error as { getResponse?: unknown }).getResponse === 'function'
  ) {
    const response = (
      error as { getResponse(): unknown }
    ).getResponse();
    if (response && typeof response === 'object' && 'code' in response) {
      return String((response as { code: unknown }).code);
    }
  }
  return undefined;
}

export {
  CouponReservation,
  Order,
  OrderItem,
  PaymentTransaction,
  Product,
  ReturnRequest,
  User,
};
