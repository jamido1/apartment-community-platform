import { inngest } from './inngest.client';
import type { RevokeExpiredResidentsJob } from './revoke-expired-residents.job';
import type { NotificationFanoutJob } from '@/notifications/notification-fanout.job';
import type { NotificationDeliverJob } from '@/notifications/notification-deliver.job';
import {
  NOTIFICATION_FANOUT_EVENT,
  NOTIFICATION_DELIVER_EVENT,
} from '@/notifications/notification-fanout.job';
import type { FanoutDto } from '@/notifications/dto/notification.dto';
import type { AnnouncementSendJob } from '@/announcements/announcement-send.job';
import type { AnnouncementSchedulerJob } from '@/announcements/announcement-scheduler.job';
import { ANNOUNCEMENT_SEND_EVENT } from '@/announcements/announcement-send.job';
import type { AutoReplyJob } from '@/messaging/jobs/auto-reply.job';
import { AUTO_REPLY_EVENT } from '@/messaging/jobs/auto-reply.job';
import type { ExpireListingsJob } from '@/marketplace/jobs/expire-listings.job';

// Set after NestJS bootstrap via initInngestFunctions()
let revokeJob: RevokeExpiredResidentsJob | null = null;
let fanoutJob: NotificationFanoutJob | null = null;
let deliverJob: NotificationDeliverJob | null = null;
let announcementSendJob: AnnouncementSendJob | null = null;
let announcementSchedulerJob: AnnouncementSchedulerJob | null = null;
let autoReplyJob: AutoReplyJob | null = null;
let expireListingsJob: ExpireListingsJob | null = null;

export function initInngestFunctions(
  revoke: RevokeExpiredResidentsJob,
  fanout: NotificationFanoutJob,
  deliver: NotificationDeliverJob,
  annSend: AnnouncementSendJob,
  annScheduler: AnnouncementSchedulerJob,
  autoReply: AutoReplyJob,
  expireListings: ExpireListingsJob,
): void {
  revokeJob = revoke;
  fanoutJob = fanout;
  deliverJob = deliver;
  announcementSendJob = annSend;
  announcementSchedulerJob = annScheduler;
  autoReplyJob = autoReply;
  expireListingsJob = expireListings;
}

export const revokeExpiredResidentsFunction = inngest.createFunction(
  { id: 'revoke-expired-residents', name: 'Revoke expired move-out grace periods' },
  { cron: '0 2 * * *' },
  async () => {
    if (!revokeJob) throw new Error('RevokeExpiredResidentsJob not initialised');
    return revokeJob.run();
  },
);

export const notificationFanoutFunction = inngest.createFunction(
  { id: 'notification-fanout', name: 'Fan out notification to multiple users' },
  { event: NOTIFICATION_FANOUT_EVENT },
  async ({ event }) => {
    if (!fanoutJob) throw new Error('NotificationFanoutJob not initialised');
    return fanoutJob.run(event as { data: FanoutDto & { channels: string[] } });
  },
);

export const notificationDeliverFunction = inngest.createFunction(
  {
    id: 'notification-deliver',
    name: 'Deliver notification to a single user',
    // Allow up to 50 concurrent deliver jobs
    concurrency: { limit: 50 },
  },
  { event: NOTIFICATION_DELIVER_EVENT },
  async ({ event }) => {
    if (!deliverJob) throw new Error('NotificationDeliverJob not initialised');
    return deliverJob.run(event as Parameters<typeof deliverJob.run>[0]);
  },
);

export const announcementSendFunction = inngest.createFunction(
  {
    id: 'announcement-send',
    name: 'Send announcement to recipients',
    concurrency: { limit: 10 },
  },
  { event: ANNOUNCEMENT_SEND_EVENT },
  async ({ event }) => {
    if (!announcementSendJob) throw new Error('AnnouncementSendJob not initialised');
    return announcementSendJob.run(event as Parameters<typeof announcementSendJob.run>[0]);
  },
);

export const announcementSchedulerFunction = inngest.createFunction(
  { id: 'announcement-scheduler', name: 'Dispatch scheduled announcements' },
  { cron: '* * * * *' },
  async () => {
    if (!announcementSchedulerJob) throw new Error('AnnouncementSchedulerJob not initialised');
    return announcementSchedulerJob.run();
  },
);

export const autoReplyFunction = inngest.createFunction(
  {
    id: 'messaging-auto-reply',
    name: 'Send auto-reply when PM has not responded within 5 minutes',
    // Delay 5 minutes before execution — Inngest handles the sleep natively
    // via event scheduling; the job checks whether a PM replied in that window
    cancelOn: [{ event: AUTO_REPLY_EVENT, if: 'async.data.conversationId == event.data.conversationId' }],
  },
  { event: AUTO_REPLY_EVENT, delay: '5m' },
  async ({ event }) => {
    if (!autoReplyJob) throw new Error('AutoReplyJob not initialised');
    return autoReplyJob.run(event as Parameters<typeof autoReplyJob.run>[0]);
  },
);

export const expireListingsFunction = inngest.createFunction(
  { id: 'expire-listings', name: 'Expire marketplace listings past their expiry date' },
  { cron: '0 2 * * *' },
  async () => {
    if (!expireListingsJob) throw new Error('ExpireListingsJob not initialised');
    return expireListingsJob.run();
  },
);
