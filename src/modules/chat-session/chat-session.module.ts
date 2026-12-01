import { Module } from '@nestjs/common';
import {
  CHAT_ACTIVITY_REPOSITORY,
  CUSTOMER_REPOSITORY,
} from '@config/constants';
import { ChatActivityModel, CustomerModel } from '@models/index';
import { RedisModule } from '../../config/redis/redis.module';
import { ChatSessionService } from './chat-session.service';

@Module({
  imports: [RedisModule],
  providers: [
    ChatSessionService,
    { provide: CHAT_ACTIVITY_REPOSITORY, useValue: ChatActivityModel },
    { provide: CUSTOMER_REPOSITORY, useValue: CustomerModel },
  ],
  exports: [ChatSessionService],
})
export class ChatSessionModule {}

