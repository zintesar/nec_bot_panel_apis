import { Injectable, Inject, Logger, OnModuleInit } from '@nestjs/common';
import * as webpush from 'web-push';
import { Op } from 'sequelize';
import { PUSH_SUBSCRIPTION_REPOSITORY } from '../../config/constants';
import { PushSubscriptionModel } from '../../models';
import {
  SubscribePushDto,
  UnsubscribePushDto,
  PushNotificationPayload,
} from './dto/push-subscription.dto';

@Injectable()
export class WebPushService implements OnModuleInit {
  private readonly logger = new Logger(WebPushService.name);

  constructor(
    @Inject(PUSH_SUBSCRIPTION_REPOSITORY)
    private readonly pushSubRepo: typeof PushSubscriptionModel,
  ) {}

  onModuleInit() {
    this.initVapid();
  }

  private initVapid() {
    const publicKey =
      process.env.VAPID_PUBLIC_KEY ||
      'BKVRhu8feH9soLovTnWPcfKshBv9dXIHYCui6uqqyTl4DWd97bPDwuPKpkcxIKY3IoOU3mOQOq2j_PzW_WsLeUs';
    const privateKey =
      process.env.VAPID_PRIVATE_KEY ||
      '-NOZUCH4mTfb5mL_jVZbPUmxqSlywrWtV-1i_TniKjs';
    const subject = process.env.VAPID_SUBJECT || 'mailto:intesarz690@gmail.com';

    try {
      webpush.setVapidDetails(subject, publicKey, privateKey);
      this.logger.log('WebPush VAPID details initialized successfully');
    } catch (error) {
      this.logger.error('Failed to initialize WebPush VAPID details', error);
    }
  }

  getVapidPublicKey(): { publicKey: string } {
    const publicKey =
      process.env.VAPID_PUBLIC_KEY ||
      'BKVRhu8feH9soLovTnWPcfKshBv9dXIHYCui6uqqyTl4DWd97bPDwuPKpkcxIKY3IoOU3mOQOq2j_PzW_WsLeUs';
    return { publicKey };
  }

  async subscribe(
    userId: string | null,
    dto: SubscribePushDto,
  ): Promise<{ success: boolean; message: string }> {
    try {
      const existing = await this.pushSubRepo.findOne({
        where: { Endpoint: dto.endpoint },
      });

      if (existing) {
        await existing.update({
          User_Id: userId || existing.User_Id,
          P256dh: dto.keys.p256dh,
          Auth: dto.keys.auth,
          User_Agent: dto.userAgent || existing.User_Agent,
          Is_Active: true,
          Updated_At: new Date(),
        });
        this.logger.log(
          `Updated push subscription for endpoint: ${dto.endpoint.substring(0, 30)}...`,
        );
      } else {
        await this.pushSubRepo.create({
          User_Id: userId || null,
          Endpoint: dto.endpoint,
          P256dh: dto.keys.p256dh,
          Auth: dto.keys.auth,
          User_Agent: dto.userAgent || null,
          Is_Active: true,
          Created_At: new Date(),
          Updated_At: new Date(),
        });
        this.logger.log(
          `Created new push subscription for endpoint: ${dto.endpoint.substring(0, 30)}...`,
        );
      }

      return {
        success: true,
        message: 'Push notification subscription saved successfully',
      };
    } catch (error) {
      this.logger.error('Error saving push subscription', error);
      throw error;
    }
  }

  async unsubscribe(
    dto: UnsubscribePushDto,
  ): Promise<{ success: boolean; message: string }> {
    try {
      const existing = await this.pushSubRepo.findOne({
        where: { Endpoint: dto.endpoint },
      });

      if (existing) {
        await existing.update({
          Is_Active: false,
          Updated_At: new Date(),
        });
        this.logger.log(
          `Deactivated push subscription for endpoint: ${dto.endpoint.substring(0, 30)}...`,
        );
      }

      return {
        success: true,
        message: 'Push notification subscription removed successfully',
      };
    } catch (error) {
      this.logger.error('Error removing push subscription', error);
      throw error;
    }
  }

  async sendPushNotificationToAgents(
    targetAgentIds: string[] | null,
    payload: PushNotificationPayload,
  ): Promise<{ sent: number; failed: number }> {
    try {
      let subscriptions: PushSubscriptionModel[] = [];

      if (targetAgentIds && targetAgentIds.length > 0) {
        subscriptions = await this.pushSubRepo.findAll({
          where: {
            User_Id: { [Op.in]: targetAgentIds },
            Is_Active: true,
          },
        });
      } else {
        // Broadcast to all active subscriptions
        subscriptions = await this.pushSubRepo.findAll({
          where: {
            Is_Active: true,
          },
        });
      }

      if (!subscriptions || subscriptions.length === 0) {
        this.logger.log('No active push subscriptions found for target agents');
        return { sent: 0, failed: 0 };
      }

      let sent = 0;
      let failed = 0;

      const payloadString = JSON.stringify(payload);

      await Promise.allSettled(
        subscriptions.map(async (sub) => {
          const pushSubscription = {
            endpoint: sub.Endpoint,
            keys: {
              p256dh: sub.P256dh,
              auth: sub.Auth,
            },
          };

          try {
            await webpush.sendNotification(pushSubscription, payloadString);
            sent++;
          } catch (err: any) {
            failed++;
            this.logger.warn(
              `Push notification delivery failed for endpoint: ${sub.Endpoint.substring(0, 30)}... Status: ${err.statusCode}`,
            );

            // If subscription has expired or is invalid (404 Not Found or 410 Gone), deactivate it
            if (err.statusCode === 404 || err.statusCode === 410) {
              this.logger.log(
                `Deactivating expired push subscription ${sub.Id} (HTTP ${err.statusCode})`,
              );
              await sub.update({ Is_Active: false, Updated_At: new Date() });
            }
          }
        }),
      );

      this.logger.log(
        `Push notifications dispatched. Sent: ${sent}, Failed: ${failed}`,
      );
      return { sent, failed };
    } catch (error) {
      this.logger.error('Error dispatching push notifications to agents', error);
      return { sent: 0, failed: 0 };
    }
  }
}
