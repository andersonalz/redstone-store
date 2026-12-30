import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { PasswordResetToken, User, Session } from '../entities/entities';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { AuthGuard, AdminGuard } from './guards';
import { SecurityModule } from '../security/security.module';
import { PasswordResetDeliveryService } from './password-reset-delivery.service';

@Module({
  imports: [TypeOrmModule.forFeature([User, Session, PasswordResetToken]), SecurityModule],
  controllers: [AuthController],
  providers: [AuthService, PasswordResetDeliveryService, AuthGuard, AdminGuard],
  exports: [AuthService, AuthGuard, AdminGuard],
})
export class AuthModule {}
