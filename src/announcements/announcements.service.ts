import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Ratelimit } from '@upstash/ratelimit';
import { Redis } from '@upstash/redis';
import { ConfigService } from '@nestjs/config';
import { inngest } from '@/jobs/inngest.client';
import { AuditService } from '@/audit/audit.service';
import { RequestContextService } from '@/context/request-context.service';
import { PropertiesRepository } from '@/properties/properties.repository';
import type { Env } from '@/config/env';
import { AnnouncementsRepository } from './announcements.repository';
import type {
  AnnouncementListQueryDto,
  CreateAnnouncementDto,
  CreateMultiPropertyAnnouncementDto,
  SendAnnouncementDto,
} from './dto/announcement.dto';
import type { AnnouncementBroadcast } from '@/db/schema';

export const ANNOUNCEMENT_SEND_EVENT = 'announcement/send.requested';

@Injectable()
export class AnnouncementsService {
  private readonly logger = new Logger(AnnouncementsService.name);
  private readonly ratelimit: Ratelimit | null;

  constructor(
    private readonly repo: AnnouncementsRepository,
    private readonly propertiesRepo: PropertiesRepository,
    private readonly audit: AuditService,
    private readonly requestContext: RequestContextService,
    config: ConfigService<Env>,
  ) {
    const redisUrl   = config.get('UPSTASH_REDIS_REST_URL',   { infer: true });
    const redisToken = config.get('UPSTASH_REDIS_REST_TOKEN', { infer: true });
    this.ratelimit =
      redisUrl && redisToken
        ? new Ratelimit({
            redis: new Redis({ url: redisUrl, token: redisToken }),
            limiter: Ratelimit.slidingWindow(20, '1 m'),
          })
        : null;
  }

  private async checkRateLimit(userId: string): Promise<void> {
    if (!this.ratelimit) return;
    const { success } = await this.ratelimit.limit(`announcement:${userId}`);
    if (!success) {
      throw new BadRequestException('Rate limit exceeded — please slow down');
    }
  }

  /**
   * Creates a draft broadcast targeting a single property.
   * Building or unit sub-targeting is optional.
   */
  async createDraft(
    propertyId: string,
    dto: CreateAnnouncementDto,
  ): Promise<{ broadcastId: string }> {
    const ctx = this.requestContext.get();
    await this.checkRateLimit(ctx.userId);

    // Validates property exists in the current org (throws 404 if not)
    await this.propertiesRepo.findById(propertyId);

    const broadcast = await this.repo.createBroadcast({
      organizationId: ctx.organizationId,
      senderUserId: ctx.userId,
      title: dto.title,
      body: dto.body,
      imageUrl: dto.imageUrl,
      isSponsored: dto.isSponsored,
      sponsorLabel: dto.sponsorLabel,
      channels: dto.channels as string[],
      status: 'draft',
    });

    const [announcement] = await this.repo.createAnnouncementBatch([
      {
        broadcastId: broadcast.id,
        organizationId: ctx.organizationId,
        propertyId,
        buildingId: dto.buildingId,
        status: 'draft',
      },
    ]);

    if (dto.unitIds?.length && announcement) {
      await this.repo.insertUnitTargets(announcement.id, dto.unitIds);
    }

    await this.audit.log('announcement.draft_created', 'announcement_broadcast', broadcast.id, {
      propertyId,
      channels: dto.channels,
    });

    this.logger.log(
      { broadcastId: broadcast.id, propertyId, orgId: ctx.organizationId },
      'Announcement draft created',
    );

    return { broadcastId: broadcast.id };
  }

  /**
   * Creates a draft broadcast targeting multiple properties or the entire org.
   * Unit-level targeting is not supported for multi-property drafts.
   */
  async createMultiPropertyDraft(
    dto: CreateMultiPropertyAnnouncementDto,
  ): Promise<{ broadcastId: string }> {
    const ctx = this.requestContext.get();
    await this.checkRateLimit(ctx.userId);

    let propertyIds: string[];

    if (dto.orgWide) {
      propertyIds = await this.propertiesRepo.findAllIds();
      if (!propertyIds.length) {
        throw new BadRequestException('No active properties found for this organization');
      }
    } else {
      // Validate all provided IDs belong to the current org
      const validIds = await this.propertiesRepo.findAllIds();
      const validSet = new Set(validIds);
      const invalid = dto.propertyIds!.filter((id) => !validSet.has(id));
      if (invalid.length) {
        throw new BadRequestException(
          `Property IDs not found in this organization: ${invalid.join(', ')}`,
        );
      }
      propertyIds = dto.propertyIds!;
    }

    const broadcast = await this.repo.createBroadcast({
      organizationId: ctx.organizationId,
      senderUserId: ctx.userId,
      title: dto.title,
      body: dto.body,
      imageUrl: dto.imageUrl,
      isSponsored: dto.isSponsored,
      sponsorLabel: dto.sponsorLabel,
      channels: dto.channels as string[],
      status: 'draft',
    });

    await this.repo.createAnnouncementBatch(
      propertyIds.map((pid) => ({
        broadcastId: broadcast.id,
        organizationId: ctx.organizationId,
        propertyId: pid,
        status: 'draft',
      })),
    );

    await this.audit.log('announcement.draft_created', 'announcement_broadcast', broadcast.id, {
      orgWide: dto.orgWide,
      propertyCount: propertyIds.length,
      channels: dto.channels,
    });

    this.logger.log(
      { broadcastId: broadcast.id, propertyCount: propertyIds.length, orgId: ctx.organizationId },
      'Multi-property announcement draft created',
    );

    return { broadcastId: broadcast.id };
  }

  /**
   * Sends or schedules a draft announcement.
   * Both paths use an atomic UPDATE WHERE status='draft' RETURNING to prevent double-send
   * in concurrent requests.
   */
  async send(broadcastId: string, dto: SendAnnouncementDto): Promise<void> {
    const ctx = this.requestContext.get();
    await this.checkRateLimit(ctx.userId);

    // Load broadcast for existence check and meaningful error messages
    const broadcast = await this.repo.findBroadcastById(broadcastId);
    if (!broadcast) throw new NotFoundException('Announcement not found');
    if (broadcast.status !== 'draft') {
      throw new BadRequestException(
        `Cannot send an announcement with status '${broadcast.status}'`,
      );
    }

    if (dto.scheduledFor) {
      const scheduledAt = new Date(dto.scheduledFor);
      if (scheduledAt <= new Date()) {
        throw new BadRequestException('scheduledFor must be in the future');
      }
      // Atomic claim: draft → scheduled. Returns false if already claimed by a concurrent request.
      const claimed = await this.repo.claimBroadcastForSchedule(broadcastId, scheduledAt);
      if (!claimed) {
        throw new BadRequestException('Announcement is already being processed');
      }
      await this.audit.log(
        'announcement.scheduled',
        'announcement_broadcast',
        broadcastId,
        { scheduledFor: dto.scheduledFor },
      );
      this.logger.log({ broadcastId, scheduledFor: dto.scheduledFor }, 'Announcement scheduled');
      return;
    }

    // Atomic claim: draft → sending. Only one concurrent caller succeeds.
    const claimed = await this.repo.claimBroadcastForSend(broadcastId);
    if (!claimed) {
      throw new BadRequestException('Announcement is already being processed');
    }

    await inngest.send({
      name: ANNOUNCEMENT_SEND_EVENT,
      data: { broadcastId, organizationId: ctx.organizationId },
    });

    await this.audit.log('announcement.send_requested', 'announcement_broadcast', broadcastId);
    this.logger.log({ broadcastId }, 'Announcement send requested');
  }

  async cancel(broadcastId: string): Promise<void> {
    const broadcast = await this.repo.findBroadcastById(broadcastId);
    if (!broadcast) throw new NotFoundException('Announcement not found');
    if (!['draft', 'scheduled'].includes(broadcast.status)) {
      throw new BadRequestException(
        `Cannot cancel an announcement with status '${broadcast.status}'`,
      );
    }

    await this.repo.cancelBroadcast(broadcastId);
    await this.audit.log('announcement.canceled', 'announcement_broadcast', broadcastId);
    this.logger.log({ broadcastId }, 'Announcement canceled');
  }

  async getById(broadcastId: string): Promise<AnnouncementBroadcast> {
    const broadcast = await this.repo.findBroadcastById(broadcastId);
    if (!broadcast) throw new NotFoundException('Announcement not found');
    return broadcast;
  }

  async listByOrg(query: AnnouncementListQueryDto): Promise<AnnouncementBroadcast[]> {
    return this.repo.listBroadcasts(query);
  }

  async listByProperty(
    propertyId: string,
    query: AnnouncementListQueryDto,
  ): Promise<AnnouncementBroadcast[]> {
    return this.repo.listBroadcastsForProperty(propertyId, query);
  }

  async getStats(
    broadcastId: string,
  ): Promise<{ sent: number; failed: number; skipped: number; pending: number; read: number }> {
    const broadcast = await this.repo.findBroadcastById(broadcastId);
    if (!broadcast) throw new NotFoundException('Announcement not found');
    return this.repo.getDeliveryStats(broadcastId);
  }

  async markRead(broadcastId: string, userId: string): Promise<void> {
    await this.repo.markRead(broadcastId, userId);
  }
}
