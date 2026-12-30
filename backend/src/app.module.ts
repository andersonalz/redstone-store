import { Module } from '@nestjs/common';
import { SiteContentModule } from './site-content/site-content.module';
import { JournalModule } from './journal/journal.module';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { ScheduleModule } from '@nestjs/schedule';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from './auth/auth.module';
import { ProductsModule } from './products/products.module';
import { OrdersModule } from './orders/orders.module';
import { AdminModule } from './admin/admin.module';
import { PaymentsModule } from './payments/payments.module';
import { entities } from './entities/entities';
import { AccountModule } from './account/account.module';
import { SecurityModule } from './security/security.module';
import { LoggingModule } from './common/logging/logging.module';
import { HealthModule } from './health/health.module';
import { AuditModule } from './audit/audit.module';
import { ReturnsModule } from './returns/returns.module';
import { databaseSslOptions } from './config/database';
import { validateEnvironment } from './config/environment';
import { releaseMigrations, selectReleaseMigrations } from './migrations';
import { OutboxModule } from './outbox/outbox.module';
import { SupportModule } from './support/support.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      expandVariables: false,
      validate: validateEnvironment,
    }),
    ScheduleModule.forRoot(),
    TypeOrmModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        type: 'postgres',
        url: config.getOrThrow<string>('DATABASE_URL'),
        entities,
        synchronize: false,
        migrations: selectReleaseMigrations(
          releaseMigrations,
          config.get<string>('MIGRATION_TARGET_TIMESTAMP'),
        ),
        migrationsRun: false,
        migrationsTransactionMode: 'each',
        extra: {
          max: databasePoolMaximum(config.get<string>('DATABASE_POOL_MAX')),
        },
        ssl: databaseSslOptions({
          NODE_ENV: config.get<string>('NODE_ENV'),
          DATABASE_SSL: config.get<string>('DATABASE_SSL'),
          DATABASE_SSL_REJECT_UNAUTHORIZED: config.get<string>(
            'DATABASE_SSL_REJECT_UNAUTHORIZED',
          ),
          DATABASE_SSL_CA_PATH: config.get<string>('DATABASE_SSL_CA_PATH'),
        }),
      }),
    }),
    LoggingModule,
    AuditModule,
    OutboxModule,
    HealthModule,
    SecurityModule,
    AuthModule,
    ProductsModule,
    ReturnsModule,
    OrdersModule,
    AccountModule,
    AdminModule,
    PaymentsModule,
    SupportModule,
    SiteContentModule,
    JournalModule,
  ],
})
export class AppModule {}

function databasePoolMaximum(value: string | undefined): number {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= 1 && parsed <= 100
    ? parsed
    : 10;
}
