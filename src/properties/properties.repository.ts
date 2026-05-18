import { Injectable, NotFoundException } from '@nestjs/common';
import { and, eq, getTableColumns, isNull, sql } from 'drizzle-orm';
import { DatabaseService } from '@/db/database.service';
import {
  properties,
  propertyStaffAssignments,
  units,
  type NewProperty,
  type NewUnit,
  type Property,
  type Unit,
} from '@/db/schema';

@Injectable()
export class PropertiesRepository {
  constructor(private readonly db: DatabaseService) {}

  async findAll(orgId: string, userId: string, orgRole: string): Promise<Property[]> {
    return this.db.withTenantContext((tx) => {
      // owners and admins see all; others see only assigned properties
      if (orgRole === 'owner' || orgRole === 'admin') {
        return tx
          .select()
          .from(properties)
          .where(and(eq(properties.organizationId, orgId), isNull(properties.archivedAt)));
      }
      return tx
        .selectDistinct(getTableColumns(properties))
        .from(properties)
        .innerJoin(
          propertyStaffAssignments,
          and(
            eq(propertyStaffAssignments.propertyId, properties.id),
            eq(propertyStaffAssignments.userId, userId),
            eq(propertyStaffAssignments.organizationId, orgId),
          ),
        )
        .where(and(eq(properties.organizationId, orgId), isNull(properties.archivedAt)));
    });
  }

  async findById(propertyId: string): Promise<Property> {
    const [p] = await this.db.withTenantContext((tx) =>
      tx.select().from(properties).where(eq(properties.id, propertyId)).limit(1),
    );
    if (!p) throw new NotFoundException('Property not found');
    return p;
  }

  async hasAccess(propertyId: string, userId: string, orgRole: string): Promise<boolean> {
    if (orgRole === 'owner' || orgRole === 'admin') return true;
    const [a] = await this.db.withTenantContext((tx) =>
      tx
        .select()
        .from(propertyStaffAssignments)
        .where(
          and(
            eq(propertyStaffAssignments.propertyId, propertyId),
            eq(propertyStaffAssignments.userId, userId),
          ),
        )
        .limit(1),
    );
    return !!a;
  }

  async create(data: NewProperty): Promise<Property> {
    const [p] = await this.db.withTenantContext((tx) =>
      tx.insert(properties).values(data).returning(),
    );
    return p!;
  }

  async update(propertyId: string, data: Partial<NewProperty>): Promise<Property> {
    const [p] = await this.db.withTenantContext((tx) =>
      tx.update(properties).set(data).where(eq(properties.id, propertyId)).returning(),
    );
    if (!p) throw new NotFoundException('Property not found');
    return p;
  }

  async archive(propertyId: string): Promise<void> {
    await this.db.withTenantContext((tx) =>
      tx
        .update(properties)
        .set({ archivedAt: new Date() })
        .where(eq(properties.id, propertyId)),
    );
  }

  async createUnit(data: NewUnit): Promise<Unit> {
    const [u] = await this.db.withTenantContext((tx) =>
      tx.insert(units).values(data).returning(),
    );
    return u!;
  }

  async bulkCreateUnits(rows: NewUnit[]): Promise<number> {
    if (rows.length === 0) return 0;
    await this.db.withTenantContext((tx) => tx.insert(units).values(rows));
    return rows.length;
  }

  async incrementUnitCount(propertyId: string, count: number): Promise<void> {
    await this.db.withTenantContext((tx) =>
      tx
        .update(properties)
        .set({ unitCountCache: sql`${properties.unitCountCache} + ${count}` })
        .where(eq(properties.id, propertyId)),
    );
  }

  /** Returns all non-archived property IDs for the current org. Used by org-wide announcements. */
  async findAllIds(): Promise<string[]> {
    const rows = await this.db.withTenantContext((tx) =>
      tx
        .select({ id: properties.id })
        .from(properties)
        .where(isNull(properties.archivedAt)),
    );
    return rows.map((r) => r.id);
  }
}
