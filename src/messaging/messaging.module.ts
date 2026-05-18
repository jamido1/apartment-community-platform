import { Module } from '@nestjs/common';
import { MessagingRepository } from './messaging.repository';
import { ConversationsService } from './conversations.service';
import { MessagingService } from './messaging.service';
import { ModerationService } from './moderation.service';
import { AblyService } from './ably.service';
import { MessagingController } from './messaging.controller';
import { PmMessagingController } from './pm-messaging.controller';
import { AutoReplyJob } from './jobs/auto-reply.job';

@Module({
  providers: [
    MessagingRepository,
    ConversationsService,
    MessagingService,
    ModerationService,
    AblyService,
    AutoReplyJob,
  ],
  controllers: [MessagingController, PmMessagingController],
  exports: [AutoReplyJob],
})
export class MessagingModule {}
