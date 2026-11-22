import { Module, Global, OnModuleInit } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { ApiLoggerService } from './api-logger.service';
import { ApiLoggerInterceptor } from './api-logger.interceptor';
import { apiLoggerProviders } from './api-logger.providers';
import { setupAxiosLogging } from './axios-logger';

@Global()
@Module({
  providers: [
    ...apiLoggerProviders,
    ApiLoggerService,
    {
      provide: APP_INTERCEPTOR,
      useClass: ApiLoggerInterceptor,
    },
  ],
  exports: [ApiLoggerService, ...apiLoggerProviders],
})
export class ApiLoggerModule implements OnModuleInit {
  constructor(private readonly apiLoggerService: ApiLoggerService) {}

  onModuleInit() {
    setupAxiosLogging(this.apiLoggerService);
  }
}
