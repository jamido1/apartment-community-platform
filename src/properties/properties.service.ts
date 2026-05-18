import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  PayloadTooLargeException,
} from '@nestjs/common';
import { parse } from 'csv-parse/sync';
import { AuditService } from '@/audit/audit.service';
import { RequestContextService } from '@/context/request-context.service';
import { CsvUnitRowSchema, type CreatePropertyDto, type CreateUnitDto, type UpdatePropertyDto } from './dto/property.dto';
import { PropertiesRepository } from './properties.repository';

const CSV_MAX_ROWS = 5_000;

@Injectable()
export class PropertiesService {
  constructor(
    private readonly repo: PropertiesRepository,
    private readonly audit: AuditService,
    private readonly requestContext: RequestContextService,
  ) {}

  list() {
    const ctx = this.requestContext.get();
    return this.repo.findAll(ctx.organizationId, ctx.userId, ctx.role);
  }

  async getById(propertyId: string) {
    const ctx = this.requestContext.get();
    const property = await this.repo.findById(propertyId);
    const canAccess = await this.repo.hasAccess(propertyId, ctx.userId, ctx.role);
    if (!canAccess) throw new ForbiddenException('You do not have access to this property');
    return property;
  }

  async create(dto: CreatePropertyDto) {
    const ctx = this.requestContext.get();
    const property = await this.repo.create({ ...dto, organizationId: ctx.organizationId });
    await this.audit.log('property_created', 'property', property.id);
    return property;
  }

  async update(propertyId: string, dto: UpdatePropertyDto) {
    await this.assertManagerAccess(propertyId);
    const property = await this.repo.update(propertyId, dto);
    await this.audit.log('property_updated', 'property', property.id, { changes: dto });
    return property;
  }

  async archive(propertyId: string) {
    const ctx = this.requestContext.get();
    if (ctx.role !== 'owner') throw new ForbiddenException('Only owners can archive properties');
    await this.repo.findById(propertyId); // assert exists + RLS
    await this.repo.archive(propertyId);
    await this.audit.log('property_archived', 'property', propertyId);
  }

  async createUnit(propertyId: string, dto: CreateUnitDto) {
    await this.assertManagerAccess(propertyId);
    const ctx = this.requestContext.get();
    const unit = await this.repo.createUnit({
      organizationId: ctx.organizationId,
      propertyId,
      buildingId: dto.buildingId ?? null,
      unitNumber: dto.unitNumber,
      beds: dto.beds,
      baths: String(dto.baths),
      squareFeet: dto.squareFeet ?? null,
    });
    await this.repo.incrementUnitCount(propertyId, 1);
    return unit;
  }

  async bulkImportUnits(
    propertyId: string,
    csvBuffer: Buffer,
  ): Promise<{ imported: number; errors: { row: number; message: string }[] }> {
    await this.assertManagerAccess(propertyId);
    const ctx = this.requestContext.get();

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

    const validRows: Parameters<typeof this.repo.bulkCreateUnits>[0] = [];
    const errors: { row: number; message: string }[] = [];

    rawRows.forEach((raw, i) => {
      const result = CsvUnitRowSchema.safeParse(raw);
      if (!result.success) {
        const msg = result.error.errors.map((e) => `${e.path.join('.')}: ${e.message}`).join('; ');
        errors.push({ row: i + 2, message: msg }); // row 1 is header
        return;
      }
      const d = result.data;
      validRows.push({
        organizationId: ctx.organizationId,
        propertyId,
        buildingId: d.building_id ?? null,
        unitNumber: d.unit_number,
        beds: d.beds,
        baths: String(d.baths),
        squareFeet: d.square_feet ?? null,
      });
    });

    const imported = await this.repo.bulkCreateUnits(validRows);
    if (imported > 0) {
      await this.repo.incrementUnitCount(propertyId, imported);
      await this.audit.log('units_bulk_imported', 'property', propertyId, {
        count: imported,
        errorCount: errors.length,
      });
    }

    return { imported, errors };
  }

  private async assertManagerAccess(propertyId: string): Promise<void> {
    const ctx = this.requestContext.get();
    if (ctx.role === 'owner' || ctx.role === 'admin') return;

    await this.repo.findById(propertyId); // assert exists + RLS
    const canAccess = await this.repo.hasAccess(propertyId, ctx.userId, ctx.role);
    if (!canAccess) {
      throw new ForbiddenException('You do not have access to this property');
    }
  }
}
