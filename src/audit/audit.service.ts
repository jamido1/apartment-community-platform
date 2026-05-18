import { Injectable } from '@nestjs/common';
import { RequestContextService } from '@/context/request-context.service';
import { DatabaseService } from '@/db/database.service';
import { auditLogs } from '@/db/schema';

@Injectable()
export class AuditService {
  constructor(
    private readonly db: DatabaseService,
    private readonly requestContext: RequestContextService,
  ) {}

  async log(
    action: string,
    resourceType: string,
    resourceId: string,
    metadata?: Record<string, unknown>,
    ip?: string,
  ): Promise<void> {
    const ctx = this.requestContext.get();
    await this.db.withTenantContext(async (tx) => {
      await tx.insert(auditLogs).values({
        organizationId: ctx.organizationId,
        actorUserId: ctx.userId,
        action,
        resourceType,
        resourceId,
        metadataJson: metadata ?? null,
        ip: ip ?? null,
      });
    });
  }

  // For operations that run outside tenant context (e.g. signup flow).
  async logDirect(
    organizationId: string,
    actorUserId: string | null,
    action: string,
    resourceType: string,
    resourceId: string,
    metadata?: Record<string, unknown>,
  ): Promise<void> {
    await this.db.db.insert(auditLogs).values({
      organizationId,
      actorUserId,
      action,
      resourceType,
      resourceId,
      metadataJson: metadata ?? null,
    });
  }
}
