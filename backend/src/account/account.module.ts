import { CartReminderService, CartReminderController } from './cart-reminders';
import { CartObservationService, CartObservationController, AdminCartsController } from './cart-observation';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import { User, UserAddress } from '../entities/entities';
import { OrdersModule } from '../orders/orders.module';
import { AccountController } from './account.controller';
import { AccountService } from './account.service';

@Module({
  imports: [TypeOrmModule.forFeature([User, UserAddress]), AuthModule, OrdersModule],
  controllers: [CartReminderController,CartObservationController, AdminCartsController,AccountController],
  providers: [CartReminderService,CartObservationService,AccountService],
})
export class AccountModule {}
