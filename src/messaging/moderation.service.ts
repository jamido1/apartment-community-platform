import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { AuditService } from '@/audit/audit.service';
import { RequestContextService } from '@/context/request-context.service';
import type { BearerUser } from '@/common/guards/bearer-auth.guard';
import type { MessageReport, MessageEvidenceSnapshot } from '@/db/schema';
import { MessagingRepository } from './messaging.repository';
import type { ReportMessageDto, SnapshotDto, ReviewReportDto } from './dto/report.dto';

@Injectable()
export class ModerationService {
  private readonly logger = new Logger(ModerationService.name);

  constructor(
    private readonly repo: MessagingRepository,
    private readonly audit: AuditService,
    private readonly requestContext: RequestContextService,
  ) {}

  async reportMessage(
    caller: BearerUser,
    orgId: string,
    msgId: string,
    dto: ReportMessageDto,
  ): Promise<MessageReport> {
    const msg = await this.repo.findMessageById(msgId, orgId, caller.id);
    if (!msg) throw new NotFoundException('Message not found');
    if (msg.senderUserId === caller.id) throw new BadRequestException('Cannot report your own message');

    const report = await this.repo.createReport(caller.id, {
      messageId: msgId,
      conversationId: msg.conversationId,
      organizationId: msg.organizationId,
      propertyId: msg.propertyId,
      reporterUserId: caller.id,
      reason: dto.reason,
    });

    await this.audit.logDirect('message.reported', 'message', msgId, {
      reportId: report.id,
      reporterUserId: caller.id,
    });

    this.logger.log({ reportId: report.id, msgId, reporterUserId: caller.id }, 'Message reported');
    return report;
  }

  async attachSnapshot(
    caller: BearerUser,
    orgId: string,
    reportId: string,
    dto: SnapshotDto,
  ): Promise<MessageEvidenceSnapshot> {
    const report = await this.repo.findReportById(reportId, orgId, caller.id);
    if (!report) throw new NotFoundException('Report not found');
    if (report.reporterUserId !== caller.id) throw new ForbiddenException('Only the reporter can attach a snapshot');

    // Verify selected messages are accessible to the reporter (they're in the conversation)
    const msgs = await this.repo.findMessagesByIds(dto.messageIds, orgId, caller.id);
    if (msgs.length !== dto.messageIds.length) {
      throw new BadRequestException('One or more message IDs are invalid or inaccessible');
    }

    const existing = await this.repo.findSnapshotByReportId(reportId, orgId, caller.id);
    if (existing) throw new ConflictException('Snapshot already attached to this report');

    const snapshotJson = msgs.map((m) => ({
      id: m.id,
      body: m.deletedAt ? '[deleted]' : m.body,
      senderUserId: m.senderUserId,
      createdAt: m.createdAt,
    }));

    const snapshot = await this.repo.createSnapshot(caller.id, {
      reportId,
      conversationId: report.conversationId,
      organizationId: report.organizationId,
      propertyId: report.propertyId,
      snapshotJson,
    });

    this.logger.log({ reportId, snapshotId: snapshot.id }, 'Evidence snapshot created');
    return snapshot;
  }

  // ── PM moderation ─────────────────────────────────────────────────────────

  async listReports(opts: { propertyId?: string; status?: string; page: number; limit: number }): Promise<MessageReport[]> {
    const ctx = this.requestContext.get();
    return this.repo.listReports(ctx.organizationId, ctx.userId, opts);
  }

  async reviewReport(reportId: string, dto: ReviewReportDto): Promise<MessageReport> {
    const ctx = this.requestContext.get();
    const report = await this.repo.findReportById(reportId, ctx.organizationId, ctx.userId);
    if (!report) throw new NotFoundException('Report not found');
    if (report.status !== 'pending') throw new ConflictException('Report is already reviewed');

    const updated = await this.repo.updateReportStatus(reportId, ctx.organizationId, ctx.userId, dto.status);
    if (!updated) throw new NotFoundException('Report not found or inaccessible');

    await this.audit.log('message_report.reviewed', 'message_report', reportId, {
      reviewedStatus: dto.status,
    });

    return updated;
  }

  async getSnapshot(reportId: string): Promise<MessageEvidenceSnapshot> {
    const ctx = this.requestContext.get();
    const snapshot = await this.repo.findSnapshotByReportId(reportId, ctx.organizationId, ctx.userId);
    if (!snapshot) throw new NotFoundException('Snapshot not found');
    return snapshot;
  }
}
