import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import { ContactMessage, NewsletterSubscription, Order, SparePartRequest } from '../entities/entities';
import { AdminSupportController, NewsletterController, SupportController } from './support.controller';
import { SupportService } from './support.service';

@Module({
  imports: [TypeOrmModule.forFeature([ContactMessage, SparePartRequest, NewsletterSubscription, Order]), AuthModule],
  controllers: [SupportController, NewsletterController, AdminSupportController],
  providers: [SupportService],
})
export class SupportModule {}
