import { Injectable, Logger } from '@nestjs/common';
import { inngest } from '@/jobs/inngest.client';
import type { FanoutDto } from './dto/notification.dto';

export const NOTIFICATION_FANOUT_EVENT = 'notification/fanout.requested';
export const NOTIFICATION_DELIVER_EVENT = 'notification/deliver.requested';

/**
 * Fanout job: receives one event for a batch of users and emits one
 * deliver event per (userId, channel, recipient) tuple.
 * The deliver job handles the actual send + delivery record.
 */
@Injectable()
export class NotificationFanoutJob {
  private readonly logger = new Logger(NotificationFanoutJob.name);

  async run(event: { data: FanoutDto & { channels: string[] } }): Promise<{ dispatched: number }> {
    const { organizationId, userIds, eventType, title, body, data, channels, propertyId,
            contextType, contextId } = event.data;

    this.logger.log(
      { organizationId, userCount: userIds.length, channels, eventType },
      'Notification fanout started',
    );

    // Emit one deliver event per user — Inngest parallelises these automatically
    const deliverEvents = userIds.map((userId) => ({
      name: NOTIFICATION_DELIVER_EVENT,
      data: {
        organizationId,
        userId,
        propertyId,
        eventType,
        title,
        body,
        data: data ?? {},
        channels,
        contextType,
        contextId,
      },
    }));

    await inngest.send(deliverEvents);

    this.logger.log({ dispatched: deliverEvents.length }, 'Notification fanout completed');
    return { dispatched: deliverEvents.length };
  }
}
