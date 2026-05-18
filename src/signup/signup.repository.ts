import { Injectable } from '@nestjs/common';
import { eq, like } from 'drizzle-orm';
import { DatabaseService } from '@/db/database.service';
import {
  organizationMemberships,
  organizations,
  type Organization,
  type OrganizationMembership,
} from '@/db/schema';

@Injectable()
export class SignupRepository {
  constructor(private readonly db: DatabaseService) {}

  async findOrgBySlug(slug: string): Promise<{ id: string } | null> {
    const [org] = await this.db.db
      .select({ id: organizations.id })
      .from(organizations)
      .where(eq(organizations.slug, slug))
      .limit(1);
    return org ?? null;
  }

  async findOrgsByDomain(email: string): Promise<{ id: string }[]> {
    const domain = email.split('@')[1]?.toLowerCase() ?? '';
    const pattern = `%@${domain}`;
    return this.db.db
      .select({ id: organizations.id })
      .from(organizations)
      .where(like(organizations.billingEmail, pattern));
  }

  async createOrgWithOwner(
    orgData: { name: string; slug: string; billingEmail: string },
    userId: string,
  ): Promise<{ org: Organization; membership: OrganizationMembership }> {
    return this.db.db.transaction(async (tx) => {
      const [newOrg] = await tx
        .insert(organizations)
        .values(orgData)
        .returning();
      const [newMembership] = await tx
        .insert(organizationMemberships)
        .values({ userId, organizationId: newOrg!.id, orgRole: 'owner' })
        .returning();
      return { org: newOrg!, membership: newMembership! };
    });
  }
}
