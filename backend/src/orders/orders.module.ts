import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import {
  AuditLog,
  CheckoutIdempotencyRecord,
  CheckoutQuoteRecord,
  Coupon,
  CouponReservation,
  InventoryMovement,
  InventoryReservation,
  InventoryReservationLine,
  Order,
  OrderItem,
  PaymentIntent,
  PaymentTransaction,
  Product,
  SiteSetting,
} from '../entities/entities';
import { ReturnsModule } from '../returns/returns.module';
import { CouponReservationService } from './coupon-reservation.service';
import { InventoryReservationService } from './inventory-reservation.service';
import { OrderLifecycleService } from './order-lifecycle.service';
import { ReservationExpiryProcessor } from './reservation-expiry.processor';
import { OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';
import { InventoryLedgerIntegrityService } from './inventory-ledger-integrity.service';
import { CheckoutQuoteService } from './checkout-quote.service';
import { CheckoutQuoteCleanupProcessor } from './checkout-quote-cleanup.processor';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Order,
      OrderItem,
      Product,
      Coupon,
      CouponReservation,
      CheckoutIdempotencyRecord,
      CheckoutQuoteRecord,
      InventoryReservation,
      InventoryReservationLine,
      InventoryMovement,
      PaymentIntent,
      PaymentTransaction,
      AuditLog,
      SiteSetting,
    ]),
    AuthModule,
    ReturnsModule,
  ],
  controllers: [OrdersController],
  providers: [
    OrdersService,
    InventoryReservationService,
    CouponReservationService,
    OrderLifecycleService,
    ReservationExpiryProcessor,
    InventoryLedgerIntegrityService,
    CheckoutQuoteService,
    CheckoutQuoteCleanupProcessor,
  ],
  exports: [
    OrdersService,
    InventoryReservationService,
    CouponReservationService,
    OrderLifecycleService,
    InventoryLedgerIntegrityService,
  ],
})
export class OrdersModule {}
