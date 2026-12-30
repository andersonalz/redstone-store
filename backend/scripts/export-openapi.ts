import { CartReminderService, CartReminderController } from '../src/account/cart-reminders';
import { JournalService, JournalController, AdminJournalController } from '../src/journal/journal.module';
import { SiteContentService, PublicSiteContentController, AdminSiteContentController } from '../src/site-content/site-content.module';
import { CartObservationService, CartObservationController, AdminCartsController } from '../src/account/cart-observation';
import { AdminCategoryController } from '../src/admin/category.controller';
import { CategoryController, CatalogProductsController } from '../src/products/category.controller';
import { CategoryService } from '../src/products/category.service';
import { FinanceQueryService } from '../src/admin/finance-query.service';
import { PaymentSettingsService } from '../src/payments/payment-settings.service';
import 'reflect-metadata';
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Module, type InjectionToken, type Provider } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { getRepositoryToken } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { AccountController } from '../src/account/account.controller';
import { AccountService } from '../src/account/account.service';
import { AdminController } from '../src/admin/admin.controller';
import { AdminOverviewService } from '../src/admin/admin-overview.service';
import { AdminService } from '../src/admin/admin.service';
import { ProductImageUploadService } from '../src/admin/product-image-upload.service';
import { OrderAdminLifecycleService } from '../src/admin/order-admin-lifecycle.service';
import { FinancialReviewController } from '../src/admin/financial-review/financial-review.controller';
import { AuthController } from '../src/auth/auth.controller';
import { AdminGuard, AuthGuard } from '../src/auth/guards';
import { AuthService } from '../src/auth/auth.service';
import { AuditService } from '../src/audit/audit.service';
import {
  AuditLog,
  Order,
  PaymentTransaction,
  Product,
  ReturnRequest,
  SiteSetting,
} from '../src/entities/entities';
import { HealthController } from '../src/health/health.controller';
import { OrdersController } from '../src/orders/orders.controller';
import { OrdersService } from '../src/orders/orders.service';
import { InventoryLedgerIntegrityService } from '../src/orders/inventory-ledger-integrity.service';
import { PaymentsController } from '../src/payments/payments.controller';
import { PaymentsService } from '../src/payments/payments.service';
import { FinancialReviewService } from '../src/payments/financial-review.service';
import { PaymentReconciliationProcessor } from '../src/payments/payment-reconciliation.processor';
import { PaymentReverseService } from '../src/payments/payment-reverse.service';
import { ProductsController } from '../src/products/products.controller';
import { ProductsService } from '../src/products/products.service';
import { ReturnManagementService } from '../src/returns/return-management.service';
import {
  AdminReturnsController,
  ReturnsController,
} from '../src/returns/returns.controller';
import { CsrfController } from '../src/security/csrf/csrf.controller';
import { CsrfService } from '../src/security/csrf/csrf.service';
import { buildOpenApiDocument } from '../src/openapi';

const inertProvider = (provide: InjectionToken): Provider => ({
  provide,
  useValue: {},
});

@Module({
  controllers: [
    CartReminderController,
    JournalController,AdminJournalController,
    PublicSiteContentController, AdminSiteContentController,
    CartObservationController, AdminCartsController,
    AdminCategoryController,
    CategoryController,
    CatalogProductsController,
    AccountController,
    AdminController,
    FinancialReviewController,
    AuthController,
    CsrfController,
    HealthController,
    OrdersController,
    PaymentsController,
    ProductsController,
    ReturnsController,
    AdminReturnsController,
  ],
  providers: [
    inertProvider(CartReminderService),
    inertProvider(JournalService),
    inertProvider(SiteContentService),
    inertProvider(CartObservationService),
    inertProvider(CategoryService),
    inertProvider(AccountService),
    inertProvider(AdminService),
    inertProvider(FinanceQueryService),
    inertProvider(PaymentSettingsService),
    inertProvider(ProductImageUploadService),
    inertProvider(AdminOverviewService),
    inertProvider(OrderAdminLifecycleService),
    inertProvider(FinancialReviewService),
    inertProvider(PaymentReconciliationProcessor),
    inertProvider(PaymentReverseService),
    inertProvider(AuthService),
    inertProvider(AuditService),
    inertProvider(CsrfService),
    inertProvider(DataSource),
    inertProvider(OrdersService),
    inertProvider(InventoryLedgerIntegrityService),
    inertProvider(PaymentsService),
    inertProvider(ProductsService),
    inertProvider(ReturnManagementService),
    { provide: AuthGuard, useValue: { canActivate: () => true } },
    { provide: AdminGuard, useValue: { canActivate: () => true } },
    ...[
      AuditLog,
      Order,
      PaymentTransaction,
      Product,
      ReturnRequest,
      SiteSetting,
    ].map((entity) => inertProvider(getRepositoryToken(entity))),
  ],
})
class OpenApiContractModule {}

async function exportOpenApi(): Promise<void> {
  const app = await NestFactory.create(OpenApiContractModule, {
    logger: ['error', 'warn'],
    abortOnError: false,
  });
  app.setGlobalPrefix('api');
  const document = buildOpenApiDocument(app);
  const target = resolve(process.cwd(), 'openapi.json');
  await writeFile(target, `${JSON.stringify(document, null, 2)}\n`, 'utf8');
  await app.close();
  process.stdout.write(`OpenAPI contract written to ${target}\n`);
}

exportOpenApi().catch((error: unknown) => {
  console.error(error instanceof Error ? error.stack ?? error.message : error);
  process.exitCode = 1;
});
