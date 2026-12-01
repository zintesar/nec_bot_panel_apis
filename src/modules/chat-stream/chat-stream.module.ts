import { Module } from '@nestjs/common';
import { ChatStreamService } from './chat-stream.service';

@Module({
  providers: [ChatStreamService],
  exports: [ChatStreamService],
})
export class ChatStreamModule {}

