import { Module } from '@nestjs/common';
import { NotificationsModule } from '@/notifications/notifications.module';
import { UsersModule } from '@/users/users.module';
import { WebhookEventsRepository } from './webhook-events.repository';
import { WebhooksService } from './webhooks.service';
import { WebhooksController } from './webhooks.controller';

@Module({
  imports: [NotificationsModule, UsersModule],
  providers: [WebhookEventsRepository, WebhooksService],
  controllers: [WebhooksController],
})
export class WebhooksModule {}
