import { Module } from '@nestjs/common';
import { FcmProvider } from './providers/fcm.provider';
import { ApnsProvider } from './providers/apns.provider';
import { SmsProvider } from './providers/sms.provider';
import { EmailProvider } from './providers/email.provider';
import { InAppProvider } from './providers/in-app.provider';
import { NotificationsRepository } from './notifications.repository';
import { DeviceTokensRepository } from './device-tokens.repository';
import { DeviceTokensController } from './device-tokens.controller';
import { NotificationsService } from './notifications.service';
import { DeviceTokensService } from './device-tokens.service';
import { NotificationFanoutJob } from './notification-fanout.job';
import { NotificationDeliverJob } from './notification-deliver.job';

@Module({
  providers: [
    FcmProvider,
    ApnsProvider,
    SmsProvider,
    EmailProvider,
    InAppProvider,
    NotificationsRepository,
    DeviceTokensRepository,
    DeviceTokensService,
    NotificationsService,
    NotificationFanoutJob,
    NotificationDeliverJob,
  ],
  controllers: [DeviceTokensController],
  exports: [
    NotificationsService,
    NotificationsRepository,
    NotificationFanoutJob,
    NotificationDeliverJob,
  ],
})
export class NotificationsModule {}
