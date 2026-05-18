import { Injectable, Logger } from '@nestjs/common';
import { inngest } from '@/jobs/inngest.client';
import { AnnouncementsRepository } from './announcements.repository';
import { ANNOUNCEMENT_SEND_EVENT } from './announcement-send.job';

/**
 * Scheduler job: runs every minute via Inngest cron.
 * Atomically claims all scheduled broadcasts that are due (UPDATE ... RETURNING)
 * and emits one send event per broadcast to the send job.
 */
@Injectable()
export class AnnouncementSchedulerJob {
  private readonly logger = new Logger(AnnouncementSchedulerJob.name);

  constructor(private readonly repo: AnnouncementsRepository) {}

  async run(): Promise<{ dispatched: number }> {
    const dueBroadcasts = await this.repo.findDueForSend();

    if (!dueBroadcasts.length) {
      return { dispatched: 0 };
    }

    await inngest.send(
      dueBroadcasts.map(({ id, organizationId }) => ({
        name: ANNOUNCEMENT_SEND_EVENT,
        data: { broadcastId: id, organizationId },
      })),
    );

    this.logger.log({ dispatched: dueBroadcasts.length }, 'Announcement scheduler dispatched sends');
    return { dispatched: dueBroadcasts.length };
  }
}
