import { ProductsModule } from '../products/products.module';
import { AdminCategoryController } from './category.controller';
import { FinanceQueryService } from './finance-query.service';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import {
  AuditLog,
  InventoryIntegrityJob,
  Order,
  PaymentIntent,
  PaymentTransaction,
  Product,
  ReturnRequest,
  SiteSetting,
} from '../entities/entities';
import { OrdersModule } from '../orders/orders.module';
import { ReturnsModule } from '../returns/returns.module';
import { AdminController } from './admin.controller';
import { AdminOverviewService } from './admin-overview.service';
import { AdminService } from './admin.service';
import { OrderAdminLifecycleService } from './order-admin-lifecycle.service';
import { InventoryIntegrityController } from './inventory-integrity.controller';
import { InventoryIntegrityJobService } from './inventory-integrity-job.service';
import { PaymentsModule } from '../payments/payments.module';
import { FinancialReviewController } from './financial-review/financial-review.controller';
import { ProductImageUploadService } from './product-image-upload.service';

@Module({
  imports: [
    ProductsModule,
    TypeOrmModule.forFeature([
      Order,
      PaymentIntent,
      Product,
      ReturnRequest,
      PaymentTransaction,
      SiteSetting,
      AuditLog,
      InventoryIntegrityJob,
    ]),
    AuthModule,
    OrdersModule,
    ReturnsModule,
    PaymentsModule,
  ],
  controllers: [AdminCategoryController, AdminController, InventoryIntegrityController, FinancialReviewController],
  providers: [
    FinanceQueryService,
    AdminService,
    AdminOverviewService,
    OrderAdminLifecycleService,
    InventoryIntegrityJobService,
    ProductImageUploadService,
  ],
})
export class AdminModule {}
