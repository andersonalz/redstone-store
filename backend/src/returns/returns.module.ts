import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import {
  AuditLog,
  Order,
  OrderItem,
  Product,
  ReturnRequest,
} from '../entities/entities';
import { ReturnManagementService } from './return-management.service';
import {
  AdminReturnsController,
  ReturnsController,
} from './returns.controller';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      AuditLog,
      Order,
      OrderItem,
      Product,
      ReturnRequest,
    ]),
    AuditModule,
    AuthModule,
  ],
  controllers: [ReturnsController, AdminReturnsController],
  providers: [ReturnManagementService],
  exports: [ReturnManagementService],
})
export class ReturnsModule {}
