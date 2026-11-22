import { Module, NestModule, MiddlewareConsumer } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { DatabaseModule } from './config/database/database.module';
import {
  LoggerMiddleware,
  NoSniffMiddleware,
  XPoweredByMiddleware,
} from './middleware';

import { interceptorProviders } from './helpers/interceptor';

import { EmailSendModule } from './modules/email-send/email-send.module';
import { KafkaModule } from './config/kafka/kafka.module';
import { AuthModule } from './modules/auth/auth.module';
import { ApifetchModule } from './modules/apifetch/apifetch.module';
import { UserModule } from './modules/user/user.module';
import { UserTypeModule } from './modules/user-type/user-type.module';
import { ChatActivityModule } from './modules/chat-activity/chat-activity.module';
import { DashboardModule } from './modules/dashboard/dashboard.module';
import { CustomerModule } from './modules/customer/customer.module';
import { WebPushModule } from './modules/web-push/web-push.module';
import { ApiLoggerModule } from './modules/api-logger/api-logger.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    DatabaseModule,
    KafkaModule,
    EmailSendModule,
    AuthModule,
    ApifetchModule,
    UserModule,
    UserTypeModule,
    ChatActivityModule,
    DashboardModule,
    CustomerModule,
    WebPushModule,
    ApiLoggerModule,
  ],
  controllers: [],
  providers: [...interceptorProviders],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(LoggerMiddleware).forRoutes('*');
  }
}
