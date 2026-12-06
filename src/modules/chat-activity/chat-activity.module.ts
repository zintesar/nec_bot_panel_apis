import { Module } from '@nestjs/common';
import { ChatActivityController } from './chat-activity.controller';
import { MediaController } from './media.controller';
import { ChatActivityService } from './chat-activity.service';
import { ChatBotService } from './chat-bot.service';
import { chatActivityProviders } from './chat-activity.providers';
import { WebPushModule } from '../web-push/web-push.module';
import { RedisModule } from '../../config/redis/redis.module';
import { AuthModule } from '../auth/auth.module';
import { ChatStreamModule } from '../chat-stream/chat-stream.module';
import { ChatSessionModule } from '../chat-session/chat-session.module';
import { WhatsAppModule } from '../whatsapp/whatsapp.module';

@Module({
  imports: [
    WebPushModule,
    RedisModule,
    AuthModule,
    ChatStreamModule,
    ChatSessionModule,
    WhatsAppModule,
  ],
  controllers: [ChatActivityController, MediaController],
  providers: [ChatActivityService, ChatBotService, ...chatActivityProviders],
  exports: [ChatActivityService, ChatBotService],
})
export class ChatActivityModule { }
