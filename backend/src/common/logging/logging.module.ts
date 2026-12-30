import { Global, Module } from '@nestjs/common';
import { HttpLoggingInterceptor } from '../interceptors/http-logging.interceptor';
import { RequestIdMiddleware } from './request-id.middleware';

@Global()
@Module({ providers: [RequestIdMiddleware, HttpLoggingInterceptor], exports: [RequestIdMiddleware, HttpLoggingInterceptor] })
export class LoggingModule {}
