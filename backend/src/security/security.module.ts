import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { CsrfController } from './csrf/csrf.controller';
import { CsrfService } from './csrf/csrf.service';
import { OriginService } from './origin/origin.service';
import { RateLimitService } from './rate-limit/rate-limit.service';
import { SecurityMiddleware } from './security.middleware';
import { RequestIdMiddleware } from '../common/logging/request-id.middleware';

@Module({ controllers: [CsrfController], providers: [CsrfService, OriginService, RateLimitService, SecurityMiddleware], exports: [CsrfService, OriginService] })
export class SecurityModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(RequestIdMiddleware, SecurityMiddleware).forRoutes('{*splat}');
  }
}
