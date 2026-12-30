import { Logger, ValidationPipe } from '@nestjs/common';
import type { CorsOptions, CorsOptionsCallback } from '@nestjs/common/interfaces/external/cors-options.interface';
import { NestFactory } from '@nestjs/core';
import cookieParser = require('cookie-parser');
import type { Request } from 'express';
import helmet from 'helmet';
import { resolve } from 'node:path';
import { NestExpressApplication } from '@nestjs/platform-express';
import { SwaggerModule } from '@nestjs/swagger';
import { ApplicationLogger } from './common/logging/application.logger';
import { OriginService } from './security/origin/origin.service';
import { isSepPaymentCallbackRequest } from './security/payment-callback-path';
import { buildOpenApiDocument } from './openapi';
import {
  isSwaggerEnabled,
  swaggerProtection,
} from './config/swagger-policy';

async function bootstrap() {
  Logger.overrideLogger(new ApplicationLogger());
  Logger.log('Starting API bootstrap...', 'Bootstrap');
  const { AppModule } = await import('./app.module');
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { abortOnError: false });
  app.enableShutdownHooks();
  app.getHttpAdapter().getInstance().set('trust proxy', 1);
  app.useStaticAssets(resolve(process.cwd(), 'upload'), {
    dotfiles: 'deny',
    index: false,
    immutable: true,
    maxAge: '7d',
    fallthrough: false,
    prefix: '/upload',
  });
  app.use(helmet({ contentSecurityPolicy: { useDefaults: true, directives: { 'default-src': ["'self'"], 'base-uri': ["'self'"], 'frame-ancestors': ["'none'"] } }, crossOriginResourcePolicy: { policy: 'same-site' } }));
  const origins = app.get(OriginService);
  const browserCors: CorsOptions = { origin: origins.corsOrigin.bind(origins), credentials: true, methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'], allowedHeaders: ['Content-Type', 'Accept', 'X-CSRF-Token'] };
  app.enableCors((request: Request, callback: CorsOptionsCallback) => {
    // SEP returns with a top-level cross-origin HTML form POST. CORS does not
    // protect navigations, so skip CORS processing for this public callback;
    // the payment service still verifies the transaction server-to-server.
    if (isSepPaymentCallbackRequest(request)) {
      callback(null, { origin: true, credentials: false, methods: ['GET', 'POST'] });
      return;
    }
    callback(null, browserCors);
  });
  app.use(cookieParser());
  app.setGlobalPrefix('api');
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }));
  if (isSwaggerEnabled()) {
    if (process.env.NODE_ENV === 'production') {
      const protection = swaggerProtection();
      app.use('/docs', protection);
      app.use('/docs-json', protection);
      app.use('/docs-yaml', protection);
    }
    SwaggerModule.setup('docs', app, buildOpenApiDocument(app));
  }
  try {
    await app.listen(Number(process.env.PORT ?? 3001));
  } catch (error) {
    await app.close();
    throw error;
  }
  Logger.log(`API listening on port ${process.env.PORT ?? 3001}`, 'Bootstrap');
}
void bootstrap().catch((error: unknown) => {
  Logger.error(error instanceof Error ? error.stack : String(error), undefined, 'Bootstrap');
  process.exitCode = 1;
});
