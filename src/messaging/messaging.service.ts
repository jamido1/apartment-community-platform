import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Ratelimit } from '@upstash/ratelimit';
import { Redis } from '@upstash/redis';
import { inngest } from '@/jobs/inngest.client';
import { RequestContextService } from '@/context/request-context.service';
import type { BearerUser } from '@/common/guards/bearer-auth.guard';
import type { Env } from '@/config/env';
import type { Message } from '@/db/schema';
import { MessagingRepository } from './messaging.repository';
import { AblyService } from './ably.service';
import type { SendMessageDto, EditMessageDto, ListMessagesQueryDto } from './dto/message.dto';

export const AUTO_REPLY_EVENT = 'messaging/auto-reply.check';

const EDIT_WINDOW_MS = 5 * 60 * 1000;

@Injectable()
export class MessagingService {
  private readonly logger = new Logger(MessagingService.name);
  private readonly sendRateLimit: Ratelimit | null;

  constructor(
    private readonly repo: MessagingRepository,
    private readonly requestContext: RequestContextService,
    private readonly ably: AblyService,
    config: ConfigService<Env>,
  ) {
    const redisUrl   = config.get('UPSTASH_REDIS_REST_URL'   as keyof Env, { infer: true }) as string | undefined;
    const redisToken = config.get('UPSTASH_REDIS_REST_TOKEN' as keyof Env, { infer: true }) as string | undefined;
    this.sendRateLimit =
      redisUrl && redisToken
        ? new Ratelimit({
            redis: new Redis({ url: redisUrl, token: redisToken }),
            limiter: Ratelimit.slidingWindow(60, '1 m'),
          })
        : null;
  }

  private async checkSendRateLimit(userId: string): Promise<void> {
    if (!this.sendRateLimit) return;
    const { success } = await this.sendRateLimit.limit(`msg-send:${userId}`);
    if (!success) throw new BadRequestException('Message rate limit exceeded');
  }

  // ── Resident send ─────────────────────────────────────────────────────────

  async sendAsResident(
    caller: BearerUser,
    orgId: string,
    conversationId: string,
    dto: SendMessageDto,
  ): Promise<Message> {
    await this.checkSendRateLimit(caller.id);

    const participant = await this.repo.findParticipant(conversationId, caller.id);
    if (!participant) throw new ForbiddenException('Not a participant in this conversation');

    // Resolve org from the participant row — bearer auth doesn't carry org context for residents
    const resolvedOrgId = participant.organizationId;

    const msg = await this.repo.createMessage(resolvedOrgId, caller.id, {
      conversationId,
      organizationId: resolvedOrgId,
      propertyId: participant.propertyId,
      senderUserId: caller.id,
      body: dto.body,
      attachmentUrl: dto.attachmentUrl,
    });

    this.ably.publishToConversation(conversationId, 'message.new', {
      id: msg.id,
      senderUserId: caller.id,
      body: dto.body,
      createdAt: msg.createdAt,
    });

    // If this is a pm_resident conversation, notify PM inbox and queue auto-reply check
    const convo = await this.repo.findConversationById(conversationId, resolvedOrgId, caller.id);
    if (convo?.type === 'pm_resident') {
      this.ably.publishToPmInbox(resolvedOrgId, convo.propertyId, 'message.new', {
        conversationId,
        messageId: msg.id,
        senderUserId: caller.id,
      });

      await inngest.send({
        name: AUTO_REPLY_EVENT,
        data: {
          conversationId,
          messageId: msg.id,
          propertyId: convo.propertyId,
          organizationId: resolvedOrgId,
          residentUserId: caller.id,
          triggeredAt: msg.createdAt.toISOString(),
        },
      });
    }

    return msg;
  }

  // ── PM send ───────────────────────────────────────────────────────────────

  async sendAsPm(conversationId: string, dto: SendMessageDto): Promise<Message> {
    const ctx = this.requestContext.get();
    await this.checkSendRateLimit(ctx.userId);

    const convo = await this.repo.findConversationById(conversationId, ctx.organizationId, ctx.userId);
    if (!convo) throw new NotFoundException('Conversation not found');
    if (convo.type !== 'pm_resident') {
      throw new ForbiddenException('PMs can only send to pm_resident conversations');
    }

    const msg = await this.repo.createMessage(ctx.organizationId, ctx.userId, {
      conversationId,
      organizationId: ctx.organizationId,
      propertyId: convo.propertyId,
      senderUserId: ctx.userId,
      body: dto.body,
      attachmentUrl: dto.attachmentUrl,
    });

    this.ably.publishToConversation(conversationId, 'message.new', {
      id: msg.id,
      senderUserId: ctx.userId,
      body: dto.body,
      createdAt: msg.createdAt,
    });

    return msg;
  }

  // ── Edit (resident only, 5-min window) ───────────────────────────────────

  async editMessage(
    caller: BearerUser,
    orgId: string,
    msgId: string,
    dto: EditMessageDto,
  ): Promise<Message> {
    const msg = await this.repo.findMessageById(msgId, orgId, caller.id);
    if (!msg) throw new NotFoundException('Message not found');
    if (msg.senderUserId !== caller.id) throw new ForbiddenException('Cannot edit another user\'s message');
    if (msg.deletedAt) throw new BadRequestException('Cannot edit a deleted message');

    const ageMs = Date.now() - msg.createdAt.getTime();
    if (ageMs > EDIT_WINDOW_MS) {
      throw new BadRequestException('Edit window expired (5 minutes)');
    }

    const updated = await this.repo.editMessage(msgId, caller.id, dto.body);
    if (!updated) throw new BadRequestException('Message could not be updated');

    this.ably.publishToConversation(msg.conversationId, 'message.edited', {
      id: msgId,
      body: dto.body,
      editedAt: updated.editedAt,
    });

    return updated;
  }

  // ── Soft delete (resident deletes own; PM deletes via moderation) ─────────

  async deleteAsResident(caller: BearerUser, orgId: string, msgId: string): Promise<void> {
    const msg = await this.repo.findMessageById(msgId, orgId, caller.id);
    if (!msg) throw new NotFoundException('Message not found');
    if (msg.senderUserId !== caller.id) throw new ForbiddenException('Cannot delete another user\'s message');

    await this.repo.softDeleteMessage(msgId, caller.id, orgId);
    this.ably.publishToConversation(msg.conversationId, 'message.deleted', { id: msgId });
  }

  async deleteAsPm(msgId: string): Promise<void> {
    const ctx = this.requestContext.get();
    const msg = await this.repo.findMessageById(msgId, ctx.organizationId, ctx.userId);
    if (!msg) throw new NotFoundException('Message not found');
    if (msg.organizationId !== ctx.organizationId) throw new ForbiddenException('Cross-tenant access denied');

    await this.repo.softDeleteMessage(msgId, ctx.userId, ctx.organizationId);
    this.ably.publishToConversation(msg.conversationId, 'message.deleted', { id: msgId });
  }

  // ── List messages ─────────────────────────────────────────────────────────

  async listForResident(
    caller: BearerUser,
    orgId: string,
    conversationId: string,
    query: ListMessagesQueryDto,
  ): Promise<Message[]> {
    const participant = await this.repo.findParticipant(conversationId, caller.id);
    if (!participant) throw new ForbiddenException('Not a participant in this conversation');

    const msgs = await this.repo.listMessages(conversationId, orgId, caller.id, {
      limit: query.limit,
      before: query.before,
    });

    // Update read cursor (fire-and-forget)
    void this.repo.updateLastRead(conversationId, caller.id);
    return msgs;
  }

  async listForPm(conversationId: string, query: ListMessagesQueryDto): Promise<Message[]> {
    const ctx = this.requestContext.get();
    return this.repo.listMessages(conversationId, ctx.organizationId, ctx.userId, {
      limit: query.limit,
      before: query.before,
    });
  }

  // ── Ably token ────────────────────────────────────────────────────────────

  async residentAblyToken(caller: BearerUser, orgId: string) {
    const convos = await this.repo.listConversationsForResident(caller.id, orgId, { page: 1, limit: 100 });
    return this.ably.residentTokenRequest(caller.id, convos.map((c) => c.id));
  }

  async pmAblyToken() {
    const ctx = this.requestContext.get();
    const convos = await this.repo.listConversationsForPm(ctx.organizationId, ctx.userId, { page: 1, limit: 200 });
    const propIds = [...new Set(convos.map((c) => c.propertyId))];
    return this.ably.pmTokenRequest(ctx.organizationId, propIds);
  }
}
