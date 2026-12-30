import { RedstoneCatalog1722200000034 } from './1722200000034-redstone-catalog';
import { Journal1722200000031 } from './1722200000031-journal';
import { ProductColors1722200000032 } from './1722200000032-product-colors';
import { PurchasableProductColors1722200000033 } from './1722200000033-purchasable-product-colors';
import { SiteContent1722200000030 } from './1722200000030-site-content';
import { CartReminderHistory1722200000029 } from './1722200000029-cart-reminder-history';
import { CartReminders1722200000028 } from './1722200000028-cart-reminders';
import { CartObservation1722200000027 } from './1722200000027-cart-observation';
import { CatalogCategories1722200000026 } from './1722200000026-catalog-categories';
import { SupportMessages1722200000025 } from './1722200000025-support-messages';
import type { MigrationInterface } from 'typeorm';
import { InitialRedstone1722200000000 } from './1722200000000-initial-redstone';
import { ProductionV1DomainContract1722200000007 } from './1722200000007-production-v1-domain-contract';
import { AuditLogIndexes1722200000008 } from './1722200000008-audit-log-indexes';
import { SepPaymentFields1722200000009 } from './1722200000009-sep-payment-fields';
import { AdminOrderLifecycle1722200000010 } from './1722200000010-admin-order-lifecycle';
import { ProductContract1722200000011 } from './1722200000011-product-contract';
import { ReturnRefundFields1722200000012 } from './1722200000012-return-refund-fields';
import { ProductionSecretHardening1722200000013 } from './1722200000013-production-secret-hardening';
import { CommerceTransactionCore1722200000014 } from './1722200000014-commerce-transaction-core';
import { CommerceCoreHardening1722200000015 } from './1722200000015-commerce-core-hardening';
import { CommerceCoreFinalization1722200000016 } from './1722200000016-commerce-core-finalization';
import { PaymentOrchestrator1722200000017 } from './1722200000017-payment-orchestrator';
import { PaymentOrchestratorHardening1722200000018 } from './1722200000018-payment-orchestrator-hardening';
import { CommerceCoreClosure1722200000019 } from './1722200000019-commerce-core-closure';
import { PaymentOrchestratorClosure1722200000020 } from './1722200000020-payment-orchestrator-closure';
import { V1SupportAndPasswordReset1722200000021 } from './1722200000021-v1-support-and-password-reset';
import { UserAddresses1722200000022 } from './1722200000022-user-addresses';
import { BootstrapAdmin1722200000023 } from './1722200000023-bootstrap-admin';
import { MultiplePaymentProviders1722200000024 } from './1722200000024-multiple-payment-providers';

type MigrationClass = new () => MigrationInterface;

export const LATEST_MIGRATION_TIMESTAMP = 1722200000033;
export const PREVIOUS_MIGRATION_TIMESTAMP = 1722200000032;
// Historical Task 24 closure boundary: LATEST_MIGRATION_TIMESTAMP = 1722200000020.

export const releaseMigrations: MigrationClass[] = [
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
  V1SupportAndPasswordReset1722200000021,
  UserAddresses1722200000022,
  BootstrapAdmin1722200000023,
  MultiplePaymentProviders1722200000024,
  SupportMessages1722200000025,
  CatalogCategories1722200000026,
  CartObservation1722200000027,
  CartReminders1722200000028,
  CartReminderHistory1722200000029,
  SiteContent1722200000030,
  Journal1722200000031,
  ProductColors1722200000032,
  PurchasableProductColors1722200000033,
  RedstoneCatalog1722200000034,
];

export function migrationTimestamp(migration: MigrationClass): number {
  const match = migration.name.match(/(\d{13})$/);
  if (!match) throw new Error(`Migration ${migration.name} has no timestamp suffix.`);
  return Number(match[1]);
}

export function selectReleaseMigrations(
  migrations: MigrationClass[],
  requestedTarget?: string,
): MigrationClass[] {
  if (!requestedTarget?.trim() || requestedTarget === 'latest') {
    return migrations;
  }
  if (!/^\d{13}$/.test(requestedTarget)) {
    throw new Error('MIGRATION_TARGET_TIMESTAMP must be latest or a 13-digit timestamp.');
  }
  const target = Number(requestedTarget);
  if (!migrations.some((migration) => migrationTimestamp(migration) === target)) {
    throw new Error(`Unknown MIGRATION_TARGET_TIMESTAMP: ${requestedTarget}`);
  }
  return migrations.filter((migration) => migrationTimestamp(migration) <= target);
}
