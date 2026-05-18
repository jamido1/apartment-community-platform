import {
  BadRequestException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Ratelimit } from '@upstash/ratelimit';
import { Redis } from '@upstash/redis';
import { ConfigService } from '@nestjs/config';
import { AuditService } from '@/audit/audit.service';
import { RequestContextService } from '@/context/request-context.service';
import type { Env } from '@/config/env';
import type { BearerUser } from '@/common/guards/bearer-auth.guard';
import { MessagingRepository } from './messaging.repository';
import { AblyService } from './ably.service';
import type { CreateConversationDto, ListConversationsQueryDto } from './dto/conversation.dto';
import type { Conversation } from '@/db/schema';

@Injectable()
export class ConversationsService {
  private readonly logger = new Logger(ConversationsService.name);
  private readonly r2rRateLimit: Ratelimit | null;

  constructor(
    private readonly repo: MessagingRepository,
    private readonly audit: AuditService,
    private readonly requestContext: RequestContextService,
    private readonly ably: AblyService,
    config: ConfigService<Env>,
  ) {
    const redisUrl   = config.get('UPSTASH_REDIS_REST_URL'   as keyof Env, { infer: true }) as string | undefined;
    const redisToken = config.get('UPSTASH_REDIS_REST_TOKEN' as keyof Env, { infer: true }) as string | undefined;
    this.r2rRateLimit =
      redisUrl && redisToken
        ? new Ratelimit({
            redis: new Redis({ url: redisUrl, token: redisToken }),
            limiter: Ratelimit.slidingWindow(10, '24 h'),
          })
        : null;
  }

  /**
   * Resident creates a new conversation. For resident_resident type the rate limit
   * of 10 new conversations per 24 h applies. PMs must not create resident_resident
   * conversations — they use pm_resident only.
   */
  async createConversation(
    caller: BearerUser,
    orgId: string,
    dto: CreateConversationDto,
  ): Promise<{ conversationId: string }> {
    if (dto.type === 'resident_resident') {
      if (this.r2rRateLimit) {
        const { success } = await this.r2rRateLimit.limit(`r2r-conv:${caller.id}`);
        if (!success) throw new HttpException('R2R conversation rate limit exceeded', 429);
      }
    }

    // Bearer auth for residents doesn't carry org context — resolve from the property
    const resolvedOrgId = orgId || (await this.repo.findOrgIdByPropertyId(dto.propertyId));
    if (!resolvedOrgId) throw new BadRequestException('Invalid propertyId: property not found');

    const now = new Date();
    const { conversation } = await this.repo.createConversation(
      resolvedOrgId,
      caller.id,
      {
        organizationId: resolvedOrgId,
        propertyId: dto.propertyId,
        type: dto.type,
        subject: dto.subject,
        lastMessageAt: now,
        createdAt: now,
        updatedAt: now,
      },
      [
        { userId: caller.id, participantType: 'resident' },
        { userId: dto.recipientUserId, participantType: 'resident' },
      ],
    );

    await this.audit.logDirect(resolvedOrgId, caller.id, 'conversation.created', 'conversation', conversation.id, {
      type: dto.type,
      propertyId: dto.propertyId,
    });

    this.ably.publishToUserInbox(dto.recipientUserId, 'conversation.new', {
      conversationId: conversation.id,
      type: dto.type,
    });

    this.logger.log({ conversationId: conversation.id, type: dto.type }, 'Conversation created');
    return { conversationId: conversation.id };
  }

  async listForResident(
    caller: BearerUser,
    orgId: string,
    query: ListConversationsQueryDto,
  ): Promise<Conversation[]> {
    return this.repo.listConversationsForResident(caller.id, orgId, query);
  }

  async listForPm(query: ListConversationsQueryDto & { propertyId?: string }): Promise<Conversation[]> {
    const ctx = this.requestContext.get();
    return this.repo.listConversationsForPm(ctx.organizationId, ctx.userId, query);
  }

  async getConversation(
    conversationId: string,
    orgId: string,
    userId: string,
  ): Promise<Conversation> {
    const convo = await this.repo.findConversationById(conversationId, orgId, userId);
    if (!convo) throw new NotFoundException('Conversation not found');
    return convo;
  }

  async getConversationForPm(conversationId: string): Promise<Conversation> {
    const ctx = this.requestContext.get();
    const convo = await this.repo.findConversationById(conversationId, ctx.organizationId, ctx.userId);
    if (!convo) throw new NotFoundException('Conversation not found');
    return convo;
  }
}
