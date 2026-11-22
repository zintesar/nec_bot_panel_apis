import {
  Controller,
  Get,
  Post,
  Body,
  UseGuards,
  Request,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { WebPushService } from './web-push.service';
import {
  SubscribePushDto,
  UnsubscribePushDto,
} from './dto/push-subscription.dto';
import { JwtAuthGuard } from '../../middleware/guards';
import {
  ApiGetVapidKeyDoc,
  ApiSubscribePushDoc,
  ApiUnsubscribePushDoc,
} from './web-push.swagger';

@ApiTags('Notification')
@Controller('notification')
export class WebPushController {
  constructor(private readonly webPushService: WebPushService) {}

  /**
   * GET /nbapi/notification/v1/vapid-public-key
   * Returns public key needed by frontend to subscribe with PushManager.
   */
  @ApiGetVapidKeyDoc()
  @Get('v1/vapid-public-key')
  getVapidPublicKey() {
    return this.webPushService.getVapidPublicKey();
  }

  /**
   * POST /nbapi/notification/v1/subscribe
   * Registers a browser push subscription for the logged-in agent.
   */
  @ApiSubscribePushDoc()
  @UseGuards(JwtAuthGuard)
  @Post('v1/subscribe')
  async subscribe(@Request() req: any, @Body() dto: SubscribePushDto) {
    const userId =
      req.user?.id || req.user?.Id || req.user?.user_id || req.user?.User_Id;
    return await this.webPushService.subscribe(userId, dto);
  }

  /**
   * POST /nbapi/notification/v1/unsubscribe
   * Deactivates a browser push subscription endpoint.
   */
  @ApiUnsubscribePushDoc()
  @UseGuards(JwtAuthGuard)
  @Post('v1/unsubscribe')
  async unsubscribe(@Body() dto: UnsubscribePushDto) {
    return await this.webPushService.unsubscribe(dto);
  }

  /**
   * POST /nbapi/notification/v1/test-subscribe
   * Registers a push subscription without JWT (for testing without login).
   */
  @Post('v1/test-subscribe')
  async testSubscribe(@Body() dto: SubscribePushDto) {
    return await this.webPushService.subscribe(null, dto);
  }

  /**
   * POST /nbapi/notification/v1/test-broadcast
   * Triggers a test push notification to all active browser subscriptions.
   */
  @Post('v1/test-broadcast')
  async testBroadcast(@Body() body: any) {
    return await this.webPushService.sendPushNotificationToAgents(null, {
      title: body?.title || '🚨 Test Push from NEC Bot',
      body: body?.body || 'Human support requested for customer +1 (631) 555-1234',
      data: { url: body?.url || '/chat/test' },
    });
  }
}
