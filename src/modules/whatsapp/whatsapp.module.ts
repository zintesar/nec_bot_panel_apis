import { Module } from '@nestjs/common';
import {
  CHAT_ACTIVITY_REPOSITORY,
  CHAT_REPOSITORY,
  CUSTOMER_REPOSITORY,
  USER_REPOSITORY,
} from '@config/constants';
import {
  ChatActivityModel,
  ChatModel,
  CustomerModel,
  UserModel,
} from '@models/index';
import { EmailSendModule } from '../email-send/email-send.module';
import { WebPushModule } from '../web-push/web-push.module';
import { ChatStreamModule } from '../chat-stream/chat-stream.module';
import { ChatSessionModule } from '../chat-session/chat-session.module';
import { R2StorageModule } from '../storage/r2-storage.module';
import { WhatsAppService } from './whatsapp.service';

@Module({
  imports: [
    EmailSendModule,
    WebPushModule,
    ChatStreamModule,
    ChatSessionModule,
    R2StorageModule,
  ],
  providers: [
    WhatsAppService,
    { provide: CHAT_ACTIVITY_REPOSITORY, useValue: ChatActivityModel },
    { provide: CHAT_REPOSITORY, useValue: ChatModel },
    { provide: USER_REPOSITORY, useValue: UserModel },
    { provide: CUSTOMER_REPOSITORY, useValue: CustomerModel },
  ],
  exports: [WhatsAppService],
})
export class WhatsAppModule {}

