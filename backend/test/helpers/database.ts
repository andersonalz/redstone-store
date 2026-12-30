import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { entities } from '../../src/entities/entities';
import { InitialRedstone1722200000000 } from '../../src/migrations/1722200000000-initial-redstone';
import { ProductionV1DomainContract1722200000007 } from '../../src/migrations/1722200000007-production-v1-domain-contract';
import { AuditLogIndexes1722200000008 } from '../../src/migrations/1722200000008-audit-log-indexes';
import { SepPaymentFields1722200000009 } from '../../src/migrations/1722200000009-sep-payment-fields';
import { AdminOrderLifecycle1722200000010 } from '../../src/migrations/1722200000010-admin-order-lifecycle';
import { ProductContract1722200000011 } from '../../src/migrations/1722200000011-product-contract';
import { ReturnRefundFields1722200000012 } from '../../src/migrations/1722200000012-return-refund-fields';
import { ProductionSecretHardening1722200000013 } from '../../src/migrations/1722200000013-production-secret-hardening';
import { CommerceTransactionCore1722200000014 } from '../../src/migrations/1722200000014-commerce-transaction-core';
import { CommerceCoreHardening1722200000015 } from '../../src/migrations/1722200000015-commerce-core-hardening';
import { CommerceCoreFinalization1722200000016 } from '../../src/migrations/1722200000016-commerce-core-finalization';
import { PaymentOrchestrator1722200000017 } from '../../src/migrations/1722200000017-payment-orchestrator';
import { PaymentOrchestratorHardening1722200000018 } from '../../src/migrations/1722200000018-payment-orchestrator-hardening';
import { CommerceCoreClosure1722200000019 } from '../../src/migrations/1722200000019-commerce-core-closure';
import { PaymentOrchestratorClosure1722200000020 } from '../../src/migrations/1722200000020-payment-orchestrator-closure';
import { MultiplePaymentProviders1722200000024 } from '../../src/migrations/1722200000024-multiple-payment-providers';
import { CatalogCategories1722200000026 } from '../../src/migrations/1722200000026-catalog-categories';
import { ProductColors1722200000032 } from '../../src/migrations/1722200000032-product-colors';
import { PurchasableProductColors1722200000033 } from '../../src/migrations/1722200000033-purchasable-product-colors';

const migrations = [
  InitialRedstone1722200000000,
  ProductionV1DomainContract1722200000007,
  AuditLogIndexes1722200000008,
  SepPaymentFields1722200000009,
  AdminOrderLifecycle1722200000010,
  ProductContract1722200000011,
  ReturnRefundFields1722200000012,
  ProductionSecretHardening1722200000013,
  CommerceTransactionCore1722200000014,
  CommerceCoreHardening1722200000015,
  CommerceCoreFinalization1722200000016,
  PaymentOrchestrator1722200000017,
  PaymentOrchestratorHardening1722200000018,
  CommerceCoreClosure1722200000019,
  PaymentOrchestratorClosure1722200000020,
  MultiplePaymentProviders1722200000024,
  CatalogCategories1722200000026,
  ProductColors1722200000032,
  PurchasableProductColors1722200000033,
];

export function integrationDatabaseUrl(): string {
  const value =
    process.env.TEST_DATABASE_URL?.trim() ??
    process.env.DATABASE_URL?.trim();
  if (!value) {
    throw new Error(
      'TEST_DATABASE_URL is required for PostgreSQL integration tests.',
    );
  }
  assertDedicatedTestDatabase(value);
  return value;
}

export function createIntegrationDataSource(): DataSource {
  return new DataSource({
    type: 'postgres',
    url: integrationDatabaseUrl(),
    entities,
    migrations,
    migrationsTransactionMode: 'each',
    synchronize: false,
    ssl: false,
  });
}

export async function resetIntegrationDatabase(
  dataSource: DataSource,
): Promise<void> {
  await dataSource.query(`
    TRUNCATE TABLE
      checkout_quotes,
      outbox_events,
      financial_reviews,
      payment_callback_inbox,
      payment_intents,
      inventory_integrity_jobs,
      checkout_idempotency_records,
      inventory_movements,
      inventory_reservation_lines,
      inventory_reservations,
      payment_callback_events,
      payment_transactions,
      coupon_reservations,
      return_requests,
      audit_logs,
      order_items,
      orders,
      coupons,
      products,
      sessions,
      users,
      site_settings
    RESTART IDENTITY CASCADE
  `);
}

export function assertDedicatedTestDatabase(value: string): void {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error('TEST_DATABASE_URL must be a valid PostgreSQL URL.');
  }
  const databaseName = parsed.pathname.replace(/^\/+/, '').toLowerCase();
  if (
    !['postgres:', 'postgresql:'].includes(parsed.protocol) ||
    !databaseName.includes('test')
  ) {
    throw new Error(
      'Refusing destructive setup: TEST_DATABASE_URL database name must contain "test".',
    );
  }
}
