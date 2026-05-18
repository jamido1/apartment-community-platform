import { Injectable, NotFoundException } from '@nestjs/common';
import { and, eq, like } from 'drizzle-orm';
import { DatabaseService } from '@/db/database.service';
import {
  organizationMemberships,
  organizations,
  propertyStaffAssignments,
  users,
  type NewOrganization,
  type Organization,
  type OrganizationMembership,
} from '@/db/schema';

@Injectable()
export class OrganizationsRepository {
  constructor(private readonly db: DatabaseService) {}

  async findCurrent(orgId: string): Promise<Organization> {
    const [org] = await this.db.withTenantContext((tx) =>
      tx.select().from(organizations).where(eq(organizations.id, orgId)).limit(1),
    );
    if (!org) throw new NotFoundException('Organization not found');
    return org;
  }

  async create(data: NewOrganization): Promise<Organization> {
    const [org] = await this.db.db.insert(organizations).values(data).returning();
    return org!;
  }

  async update(orgId: string, data: Partial<NewOrganization>): Promise<Organization> {
    const [org] = await this.db.withTenantContext((tx) =>
      tx.update(organizations).set(data).where(eq(organizations.id, orgId)).returning(),
    );
    if (!org) throw new NotFoundException('Organization not found');
    return org;
  }

  async findMembership(userId: string, orgId: string): Promise<OrganizationMembership | null> {
    const [m] = await this.db.withTenantContext((tx) =>
      tx
        .select()
        .from(organizationMemberships)
        .where(
          and(
            eq(organizationMemberships.userId, userId),
            eq(organizationMemberships.organizationId, orgId),
            eq(organizationMemberships.status, 'active'),
          ),
        )
        .limit(1),
    );
    return m ?? null;
  }

  async listTeam(orgId: string) {
    return this.db.withTenantContext((tx) =>
      tx
        .select({
          userId: users.id,
          name: users.name,
          email: users.email,
          orgRole: organizationMemberships.orgRole,
          joinedAt: organizationMemberships.joinedAt,
        })
        .from(organizationMemberships)
        .innerJoin(users, eq(organizationMemberships.userId, users.id))
        .where(
          and(
            eq(organizationMemberships.organizationId, orgId),
            eq(organizationMemberships.status, 'active'),
          ),
        ),
    );
  }

  async listTeamWithAssignments(orgId: string) {
    const members = await this.listTeam(orgId);
    const assignments = await this.db.withTenantContext((tx) =>
      tx
        .select()
        .from(propertyStaffAssignments)
        .where(eq(propertyStaffAssignments.organizationId, orgId)),
    );
    return members.map((m) => ({
      ...m,
      propertyAssignments: assignments.filter((a) => a.userId === m.userId),
    }));
  }

  async upsertMembership(
    userId: string,
    orgId: string,
    orgRole: string,
  ): Promise<OrganizationMembership> {
    const [m] = await this.db.withTenantContext((tx) =>
      tx
        .insert(organizationMemberships)
        .values({ userId, organizationId: orgId, orgRole })
        .onConflictDoUpdate({
          target: [organizationMemberships.userId, organizationMemberships.organizationId],
          set: { orgRole },
        })
        .returning(),
    );
    return m!;
  }

  async removeMembership(userId: string, orgId: string): Promise<void> {
    await this.db.withTenantContext((tx) =>
      tx
        .update(organizationMemberships)
        .set({ status: 'suspended' })
        .where(
          and(
            eq(organizationMemberships.userId, userId),
            eq(organizationMemberships.organizationId, orgId),
          ),
        ),
    );
  }

  async replacePropertyAssignments(
    userId: string,
    orgId: string,
    assignments: { propertyId: string; propertyRole: string }[],
    assignedByUserId: string,
  ): Promise<void> {
    await this.db.withTenantContext(async (tx) => {
      await tx
        .delete(propertyStaffAssignments)
        .where(
          and(
            eq(propertyStaffAssignments.userId, userId),
            eq(propertyStaffAssignments.organizationId, orgId),
          ),
        );
      if (assignments.length > 0) {
        await tx.insert(propertyStaffAssignments).values(
          assignments.map((a) => ({
            organizationId: orgId,
            userId,
            propertyId: a.propertyId,
            propertyRole: a.propertyRole,
            assignedByUserId,
          })),
        );
      }
    });
  }

  async findBySlug(slug: string): Promise<Organization | null> {
    const [org] = await this.db.db
      .select()
      .from(organizations)
      .where(eq(organizations.slug, slug))
      .limit(1);
    return org ?? null;
  }

  async findByDomain(pattern: string) {
    // Cross-org query for duplicate domain check — runs outside tenant context.
    // pattern is a LIKE expression, e.g. '%@acme.com'
    return this.db.db
      .select({ id: organizations.id, billingEmail: organizations.billingEmail })
      .from(organizations)
      .where(like(organizations.billingEmail, pattern));
  }

  async transferOwnership(
    fromUserId: string,
    toUserId: string,
    orgId: string,
  ): Promise<void> {
    await this.db.withTenantContext(async (tx) => {
      await tx
        .insert(organizationMemberships)
        .values({ userId: fromUserId, organizationId: orgId, orgRole: 'admin' })
        .onConflictDoUpdate({
          target: [organizationMemberships.userId, organizationMemberships.organizationId],
          set: { orgRole: 'admin' },
        });
      await tx
        .insert(organizationMemberships)
        .values({ userId: toUserId, organizationId: orgId, orgRole: 'owner' })
        .onConflictDoUpdate({
          target: [organizationMemberships.userId, organizationMemberships.organizationId],
          set: { orgRole: 'owner' },
        });
    });
  }
}
