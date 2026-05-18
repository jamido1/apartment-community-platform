import { Injectable, Logger } from '@nestjs/common';
import { NotificationsService } from './notifications.service';
import { NotificationsRepository } from './notifications.repository';
import { ApnsProvider } from './providers/apns.provider';

interface DeliverEventData {
  organizationId: string;
  userId: string;
  propertyId?: string;
  eventType: string;
  title: string;
  body: string;
  data: Record<string, string>;
  channels: string[];
  contextType?: string;
  contextId?: string;
}

/**
 * Deliver job: resolves tokens/preferences for one user and sends
 * each enabled channel. One Inngest invocation per user per fanout batch.
 */
@Injectable()
export class NotificationDeliverJob {
  private readonly logger = new Logger(NotificationDeliverJob.name);

  constructor(
    private readonly notificationsService: NotificationsService,
    private readonly repo: NotificationsRepository,
    private readonly apns: ApnsProvider,
  ) {}

  async run(event: { data: DeliverEventData }): Promise<void> {
    const { organizationId, userId, eventType, title, body, data, channels,
            contextType, contextId } = event.data;

    const [deviceTokens, contact] = await Promise.all([
      this.repo.getDeviceTokensForUser(userId),
      this.repo.getUserContactInfo(userId),
    ]);

    const sends: Promise<void>[] = [];

    for (const channel of channels) {
      if (channel === 'push') {
        for (const dt of deviceTokens) {
          if (dt.platform === 'ios') {
            sends.push(
              this.apns.send({ title, body, recipient: dt.token, data }).then(async (result) => {
                await this.notificationsService.recordDelivery({
                  organizationId,
                  userId,
                  channel: 'push',
                  eventType,
                  title,
                  body,
                  data,
                  result,
                  contextType,
                  contextId,
                });
              }),
            );
          } else {
            sends.push(
              this.notificationsService.sendAndRecord({
                organizationId,
                userId,
                recipient: dt.token,
                channel: 'push',
                eventType,
                title,
                body,
                data,
                contextType,
                contextId,
              }),
            );
          }
        }
      } else if (channel === 'sms') {
        if (!contact?.phone) {
          this.logger.debug({ userId }, 'SMS skipped — no phone number on record');
          continue;
        }
        sends.push(
          this.notificationsService.sendAndRecord({
            organizationId,
            userId,
            recipient: contact.phone,
            channel: 'sms',
            eventType,
            title,
            body,
            data,
            contextType,
            contextId,
          }),
        );
      } else if (channel === 'email') {
        if (!contact?.email) {
          this.logger.debug({ userId }, 'Email skipped — no email on record');
          continue;
        }
        sends.push(
          this.notificationsService.sendAndRecord({
            organizationId,
            userId,
            recipient: contact.email,
            channel: 'email',
            eventType,
            title,
            body,
            data,
            contextType,
            contextId,
          }),
        );
      } else if (channel === 'in_app') {
        sends.push(
          this.notificationsService.sendAndRecord({
            organizationId,
            userId,
            recipient: userId,
            channel: 'in_app',
            eventType,
            title,
            body,
            data,
            contextType,
            contextId,
          }),
        );
      }
    }

    await Promise.allSettled(sends);

    this.logger.debug(
      { userId, channels, sentCount: sends.length },
      'Deliver job completed',
    );
  }
}
