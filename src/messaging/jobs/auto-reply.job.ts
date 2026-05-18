import { Injectable, Logger } from '@nestjs/common';
import { MessagingRepository } from '../messaging.repository';

export const AUTO_REPLY_EVENT = 'messaging/auto-reply.check';

const AUTO_REPLY_DELAY_MS = 5 * 60 * 1000;

// System bot user ID — must match the seed row in users table
// Created during migration; used as sender for automated messages
const SYSTEM_BOT_USER_ID = '00000000-0000-0000-0000-000000000001';

const AUTO_REPLY_BODY =
  "Thanks for reaching out! Our property management team will get back to you during business hours. We typically respond within 24 hours.";

interface AutoReplyEventData {
  conversationId: string;
  messageId: string;
  propertyId: string;
  organizationId: string;
  residentUserId: string;
  triggeredAt: string; // ISO timestamp of when the Inngest event was sent
}

@Injectable()
export class AutoReplyJob {
  private readonly logger = new Logger(AutoReplyJob.name);

  constructor(private readonly repo: MessagingRepository) {}

  async run(event: { data: AutoReplyEventData }): Promise<{ replied: boolean }> {
    const { conversationId, organizationId, triggeredAt, propertyId } = event.data;

    const triggerTime = new Date(triggeredAt);

    // Check if any PM has replied since the triggering resident message
    const pmReplyCount = await this.repo.countPmRepliesSince(
      conversationId,
      triggerTime,
      organizationId,
    );

    if (pmReplyCount > 0) {
      this.logger.log({ conversationId }, 'PM already replied — skipping auto-reply');
      return { replied: false };
    }

    await this.repo.createAutoReply(organizationId, SYSTEM_BOT_USER_ID, {
      conversationId,
      organizationId,
      propertyId,
      senderUserId: SYSTEM_BOT_USER_ID,
      body: AUTO_REPLY_BODY,
    });

    this.logger.log({ conversationId }, 'Auto-reply sent');
    return { replied: true };
  }
}
