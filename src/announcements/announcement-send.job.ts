import { Injectable, Logger } from '@nestjs/common';
import { inngest } from '@/jobs/inngest.client';
import { NOTIFICATION_FANOUT_EVENT } from '@/notifications/notification-fanout.job';
import { AnnouncementsRepository } from './announcements.repository';

export const ANNOUNCEMENT_SEND_EVENT = 'announcement/send.requested';

interface SendEventData {
  broadcastId: string;
  organizationId: string;
}

/**
 * Send job: loads the broadcast + all per-property announcements, resolves recipients
 * per property (3-level targeting), emits one NOTIFICATION_FANOUT_EVENT per property,
 * then marks the broadcast sent.
 *
 * Channel selection:
 *   - Active residents:  use broadcast.channels as-is (e.g. ['push','email'])
 *   - Invited residents: replace 'push' with 'sms' (no push token yet)
 */
@Injectable()
export class AnnouncementSendJob {
  private readonly logger = new Logger(AnnouncementSendJob.name);

  constructor(private readonly repo: AnnouncementsRepository) {}

  async run(event: { data: SendEventData }): Promise<{ propertyCount: number }> {
    const { broadcastId, organizationId } = event.data;

    const broadcastWithAnn = await this.repo.findBroadcastWithAnnouncements(
      broadcastId,
      organizationId,
    );

    if (!broadcastWithAnn) {
      this.logger.warn({ broadcastId }, 'Announcement send job: broadcast not found');
      return { propertyCount: 0 };
    }

    const { announcements: propertyAnnouncements, channels, ...broadcast } = broadcastWithAnn;

    // Status is already 'sending' — set atomically by the PM endpoint (immediate) or
    // findDueForSend() (scheduled) before this job was dispatched.

    // Batch all recipient lookups: 3 queries instead of N*4
    const recipientsByAnn = await this.repo.findAllRecipientsForBroadcast(
      propertyAnnouncements,
      organizationId,
    );

    const fanoutEvents: Array<{ name: string; data: object }> = [];

    for (const ann of propertyAnnouncements) {
      const recipients = recipientsByAnn.get(ann.id) ?? [];
      if (!recipients.length) continue;

      const activeUserIds = recipients
        .filter((r) => r.status === 'active')
        .map((r) => r.userId);

      const invitedUserIds = recipients
        .filter((r) => r.status === 'invited')
        .map((r) => r.userId);

      if (activeUserIds.length) {
        fanoutEvents.push({
          name: NOTIFICATION_FANOUT_EVENT,
          data: {
            organizationId,
            propertyId: ann.propertyId,
            userIds: activeUserIds,
            eventType: 'announcement',
            title: broadcast.title,
            body: broadcast.body,
            data: {
              broadcastId,
              announcementId: ann.id,
              ...(broadcast.imageUrl ? { imageUrl: broadcast.imageUrl } : {}),
              ...(broadcast.isSponsored ? { isSponsored: 'true', sponsorLabel: broadcast.sponsorLabel ?? '' } : {}),
            },
            channels,
            contextType: 'announcement',
            contextId: broadcastId,
          },
        });
      }

      if (invitedUserIds.length) {
        // Invited residents have no push token — replace 'push' with 'sms' for SMS fallback
        const invitedChannels = channels
          .map((c: string) => (c === 'push' ? 'sms' : c))
          .filter((c: string, i: number, arr: string[]) => arr.indexOf(c) === i);

        fanoutEvents.push({
          name: NOTIFICATION_FANOUT_EVENT,
          data: {
            organizationId,
            propertyId: ann.propertyId,
            userIds: invitedUserIds,
            eventType: 'announcement',
            title: broadcast.title,
            body: broadcast.body,
            data: {
              broadcastId,
              announcementId: ann.id,
              ...(broadcast.imageUrl ? { imageUrl: broadcast.imageUrl } : {}),
              ...(broadcast.isSponsored ? { isSponsored: 'true', sponsorLabel: broadcast.sponsorLabel ?? '' } : {}),
            },
            channels: invitedChannels,
            contextType: 'announcement',
            contextId: broadcastId,
          },
        });
      }
    }

    if (fanoutEvents.length) {
      await inngest.send(fanoutEvents);
    }

    await this.repo.markBroadcastSent(broadcastId);

    this.logger.log(
      { broadcastId, propertyCount: propertyAnnouncements.length, fanoutBatches: fanoutEvents.length },
      'Announcement send job completed',
    );

    return { propertyCount: propertyAnnouncements.length };
  }
}
