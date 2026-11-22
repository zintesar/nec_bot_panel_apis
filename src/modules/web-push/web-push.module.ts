import { Module } from '@nestjs/common';
import { WebPushService } from './web-push.service';
import { WebPushController } from './web-push.controller';
import { webPushProviders } from './web-push.providers';

@Module({
  controllers: [WebPushController],
  providers: [WebPushService, ...webPushProviders],
  exports: [WebPushService],
})
export class WebPushModule {}
