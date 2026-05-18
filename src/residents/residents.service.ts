import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  PayloadTooLargeException,
} from '@nestjs/common';
import { parse } from 'csv-parse/sync';
import { Ratelimit } from '@upstash/ratelimit';
import { Redis } from '@upstash/redis';
import { ConfigService } from '@nestjs/config';
import { AuditService } from '@/audit/audit.service';
import { RequestContextService } from '@/context/request-context.service';
import type { Env } from '@/config/env';
import { PropertiesRepository } from '@/properties/properties.repository';
import {
  CsvResidentRowSchema,
  type AddResidentDto,
  type MoveOutDto,
  type ResidentListQueryDto,
} from './dto/resident.dto';
import { ResidentsRepository } from './residents.repository';

const CSV_MAX_ROWS = 5_000;
const MOVE_OUT_GRACE_DAYS = 90;

@Injectable()
export class ResidentsService {
  private readonly logger = new Logger(ResidentsService.name);
  private readonly ratelimit: Ratelimit | null;

  constructor(
    private readonly repo: ResidentsRepository,
    private readonly audit: AuditService,
    private readonly requestContext: RequestContextService,
    private readonly propertiesRepo: PropertiesRepository,
    config: ConfigService<Env>,
  ) {
    const redisUrl = config.get('UPSTASH_REDIS_REST_URL', { infer: true });
    const redisToken = config.get('UPSTASH_REDIS_REST_TOKEN', { infer: true });
    this.ratelimit =
      redisUrl && redisToken
        ? new Ratelimit({
            redis: new Redis({ url: redisUrl, token: redisToken }),
            limiter: Ratelimit.slidingWindow(30, '1 m'),
          })
        : null;
  }

  async list(propertyId: string, query: ResidentListQueryDto) {
    await this.assertPropertyAccess(propertyId);
    return this.repo.findAll(propertyId, query);
  }

  async getById(propertyId: string, membershipId: string) {
    await this.assertPropertyAccess(propertyId);
    return this.repo.findByIdForProperty(membershipId, propertyId);
  }

  async addResident(propertyId: string, dto: AddResidentDto) {
    const ctx = this.requestContext.get();
    await this.assertPropertyAccess(propertyId);
    await this.checkRateLimit(`add_resident:${ctx.userId}`);

    const property = await this.propertiesRepo.findById(propertyId);

    const membership = await this.repo.createMembership({
      organizationId: ctx.organizationId,
      userId: ctx.userId, // placeholder — overwritten on acceptance
      propertyId,
      unitId: dto.unitId ?? undefined,
      inviteeEmail: dto.inviteeEmail ?? undefined,
      inviteePhone: dto.inviteePhone ?? undefined,
      inviteeName: dto.inviteeName,
      status: 'invited',
    });

    await this.audit.log('resident.invited', 'resident_membership', membership.id, {
      propertyId,
      propertyName: property.name,
    });

    return membership;
  }

  async moveOut(propertyId: string, membershipId: string, dto: MoveOutDto) {
    await this.assertPropertyAccess(propertyId);

    const membership = await this.repo.getMembershipById(membershipId);
    if (!membership) throw new NotFoundException('Resident not found');
    if (membership.propertyId !== propertyId) throw new ForbiddenException('Resident not in this property');
    if (membership.status !== 'active') {
      throw new BadRequestException('Only active residents can be moved out');
    }

    const graceUntil = new Date();
    graceUntil.setDate(graceUntil.getDate() + MOVE_OUT_GRACE_DAYS);

    await this.repo.markMovedOut(membershipId, graceUntil);

    await this.audit.log('resident.moved_out', 'resident_membership', membershipId, {
      graceUntil,
      note: dto.note,
    });
  }

  async bulkImport(
    propertyId: string,
    csvBuffer: Buffer,
  ): Promise<{ imported: number; errors: { row: number; field: string; message: string }[] }> {
    const ctx = this.requestContext.get();
    await this.assertPropertyAccess(propertyId);
    await this.checkRateLimit(`bulk_import:${ctx.userId}`);

    let rawRows: Record<string, string>[];
    try {
      rawRows = parse(csvBuffer, {
        columns: true,
        skip_empty_lines: true,
        trim: true,
      }) as Record<string, string>[];
    } catch {
      throw new BadRequestException({
        error: { code: 'CSV_PARSE_ERROR', message: 'Could not parse CSV file' },
      });
    }

    if (rawRows.length > CSV_MAX_ROWS) {
      throw new PayloadTooLargeException({
        error: {
          code: 'CSV_TOO_LARGE',
          message: `CSV must have at most ${CSV_MAX_ROWS} data rows`,
        },
      });
    }

    const errors: { row: number; field: string; message: string }[] = [];
    let imported = 0;
    const seenUnits = new Set<string>();

    for (let i = 0; i < rawRows.length; i++) {
      const result = CsvResidentRowSchema.safeParse(rawRows[i]);
      if (!result.success) {
        result.error.errors.forEach((e) => {
          errors.push({ row: i + 2, field: e.path.join('.'), message: e.message });
        });
        continue;
      }

      const d = result.data;
      const unitId = d.unit_id || undefined;

      // Duplicate unit assignment check within the same CSV
      if (unitId) {
        if (seenUnits.has(unitId)) {
          errors.push({ row: i + 2, field: 'unit_id', message: 'Duplicate unit assignment in CSV' });
          continue;
        }
        seenUnits.add(unitId);
      }

      await this.repo.createMembership({
        organizationId: ctx.organizationId,
        userId: ctx.userId, // placeholder
        propertyId,
        unitId: unitId ?? undefined,
        inviteeEmail: d.email || undefined,
        inviteePhone: d.phone || undefined,
        inviteeName: d.name,
        status: 'invited',
      });
      imported++;
    }

    if (imported > 0) {
      await this.audit.log('resident.bulk_imported', 'property', propertyId, {
        imported,
        errorCount: errors.length,
      });
    }

    return { imported, errors };
  }

  private async assertPropertyAccess(propertyId: string): Promise<void> {
    const ctx = this.requestContext.get();
    if (ctx.role === 'owner' || ctx.role === 'admin') return;
    const canAccess = await this.propertiesRepo.hasAccess(propertyId, ctx.userId, ctx.role);
    if (!canAccess) throw new ForbiddenException('You do not have access to this property');
  }

  private async checkRateLimit(identifier: string): Promise<void> {
    if (!this.ratelimit) return;
    let success: boolean;
    try {
      ({ success } = await this.ratelimit.limit(identifier));
    } catch (err) {
      // Redis connectivity failure — skip rate limiting rather than fail the request
      this.logger.warn({ err }, 'Rate limit check failed — proceeding without limit');
      return;
    }
    if (!success) {
      throw new BadRequestException({
        error: { code: 'RATE_LIMITED', message: 'Too many requests — please slow down' },
      });
    }
  }
}
