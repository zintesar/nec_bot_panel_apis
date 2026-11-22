import { applyDecorators } from '@nestjs/common';
import {
  ApiOperation,
  ApiResponse,
  ApiBearerAuth,
  ApiBody,
} from '@nestjs/swagger';
import { SubscribePushDto, UnsubscribePushDto } from './dto/push-subscription.dto';

export function ApiGetVapidKeyDoc() {
  return applyDecorators(
    ApiOperation({
      summary: 'Get VAPID public key',
      description: 'Returns the server VAPID public key for Web Push subscription in browser service worker',
    }),
    ApiResponse({
      status: 200,
      description: 'VAPID public key retrieved successfully',
      schema: {
        example: {
          publicKey: 'BKVRhu8feH9soLovTnWPcfKshBv9dXIHYCui6uqqyTl4DWd97bPDwuPKpkcxIKY3IoOU3mOQOq2j_PzW_WsLeUs',
        },
      },
    }),
  );
}

export function ApiSubscribePushDoc() {
  return applyDecorators(
    ApiOperation({
      summary: 'Subscribe to web push notifications',
      description: 'Saves or updates browser push subscription credentials for the authenticated agent',
    }),
    ApiBearerAuth(),
    ApiBody({ type: SubscribePushDto }),
    ApiResponse({
      status: 200,
      description: 'Push subscription registered successfully',
      schema: {
        example: {
          success: true,
          message: 'Push notification subscription saved successfully',
        },
      },
    }),
    ApiResponse({ status: 401, description: 'Unauthorized' }),
  );
}

export function ApiUnsubscribePushDoc() {
  return applyDecorators(
    ApiOperation({
      summary: 'Unsubscribe from web push notifications',
      description: 'Deactivates the push subscription for the provided endpoint',
    }),
    ApiBearerAuth(),
    ApiBody({ type: UnsubscribePushDto }),
    ApiResponse({
      status: 200,
      description: 'Push subscription removed successfully',
      schema: {
        example: {
          success: true,
          message: 'Push notification subscription removed successfully',
        },
      },
    }),
    ApiResponse({ status: 401, description: 'Unauthorized' }),
  );
}
