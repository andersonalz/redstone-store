import 'reflect-metadata';
import { ConfigModule } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { databaseSslOptions } from './config/database';
import { entities } from './entities/entities';
import { releaseMigrations, selectReleaseMigrations } from './migrations';

ConfigModule.forRoot({ envFilePath: ['.env.local', '.env'] });

export default new DataSource({
  type: 'postgres',
  url: process.env.DATABASE_URL,
  entities,
  migrations: selectReleaseMigrations(
    releaseMigrations,
    process.env.MIGRATION_TARGET_TIMESTAMP,
  ),
  migrationsTransactionMode: 'each',
  ssl: databaseSslOptions(),
});
