import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsNotEmpty, IsOptional, IsString, ValidateNested } from 'class-validator';

export class SubscriptionKeysDto {
  @ApiProperty({
    description: 'p256dh key from PushSubscription',
    example: 'BKVRhu8feH9soLovTnWPcfKshBv9dXIHYCui6uqqyTl4DWd97bPDwuPKpkcxIKY3IoOU3mOQOq2j_PzW_WsLeUs',
  })
  @IsNotEmpty()
  @IsString()
  p256dh: string;

  @ApiProperty({
    description: 'auth secret from PushSubscription',
    example: 'tBHItJI5svbpez7KI4CCXg',
  })
  @IsNotEmpty()
  @IsString()
  auth: string;
}

export class SubscribePushDto {
  @ApiProperty({
    description: 'Push service endpoint URL',
    example: 'https://fcm.googleapis.com/fcm/send/fN23...',
  })
  @IsNotEmpty()
  @IsString()
  endpoint: string;

  @ApiProperty({
    description: 'Push subscription cryptographic keys',
    type: SubscriptionKeysDto,
  })
  @ValidateNested()
  @Type(() => SubscriptionKeysDto)
  keys: SubscriptionKeysDto;

  @ApiProperty({
    description: 'User Agent or device identifier string',
    required: false,
    example: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)...',
  })
  @IsOptional()
  @IsString()
  userAgent?: string;
}

export class UnsubscribePushDto {
  @ApiProperty({
    description: 'Push service endpoint URL to unsubscribe',
    example: 'https://fcm.googleapis.com/fcm/send/fN23...',
  })
  @IsNotEmpty()
  @IsString()
  endpoint: string;
}

export interface PushNotificationPayload {
  title: string;
  body: string;
  icon?: string;
  badge?: string;
  tag?: string;
  data?: Record<string, any>;
}
