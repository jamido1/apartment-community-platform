import { Injectable } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import { DatabaseService } from '@/db/database.service';
import {
  invitations,
  organizationMemberships,
  propertyStaffAssignments,
  type Invitation,
  type NewInvitation,
  type PropertyAssignmentJson,
} from '@/db/schema';

@Injectable()
export class InvitationsRepository {
  constructor(private readonly db: DatabaseService) {}

  async create(data: NewInvitation): Promise<Invitation> {
    const [inv] = await this.db.withTenantContext((tx) =>
      tx.insert(invitations).values(data).returning(),
    );
    return inv!;
  }

  async findByToken(token: string): Promise<Invitation | null> {
    // Open path: set org_id = '' to satisfy the ri_select open-path policy clause.
    const [inv] = await this.db.db.transaction(async (tx) => {
      await tx.execute(sql`SELECT set_config('app.current_org_id', '', true)`);
      return tx.select().from(invitations).where(eq(invitations.token, token)).limit(1);
    });
    return inv ?? null;
  }

  async findById(id: string): Promise<Invitation | null> {
    const [inv] = await this.db.withTenantContext((tx) =>
      tx.select().from(invitations).where(eq(invitations.id, id)).limit(1),
    );
    return inv ?? null;
  }

  async updateStatus(id: string, status: 'revoked' | 'expired'): Promise<void> {
    // Runs inside tenant context — for revoke and expiry flows that have org context.
    await this.db.withTenantContext((tx) =>
      tx.update(invitations).set({ status }).where(eq(invitations.id, id)),
    );
  }

  async acceptTransaction(
    invitation: Invitation,
    acceptingUserId: string,
  ): Promise<void> {
    const assignments = (invitation.propertyAssignmentsJson ?? []) as PropertyAssignmentJson[];

    await this.db.db.transaction(async (tx) => {
      // Set both org and user context so INSERT/UPDATE policies are satisfied.
      await tx.execute(sql`
        SELECT set_config('app.current_org_id', ${invitation.organizationId}, true),
               set_config('app.current_user_id', ${acceptingUserId}, true)
      `);

      await tx
        .insert(organizationMemberships)
        .values({
          userId: acceptingUserId,
          organizationId: invitation.organizationId,
          orgRole: invitation.orgRole,
        })
        .onConflictDoUpdate({
          target: [organizationMemberships.userId, organizationMemberships.organizationId],
          set: { orgRole: invitation.orgRole, status: 'active' },
        });

      if (assignments.length > 0) {
        await tx.insert(propertyStaffAssignments).values(
          assignments.map((a) => ({
            organizationId: invitation.organizationId,
            userId: acceptingUserId,
            propertyId: a.propertyId,
            propertyRole: a.propertyRole,
          })),
        );
      }

      await tx
        .update(invitations)
        .set({ status: 'accepted', acceptedAt: new Date(), acceptedByUserId: acceptingUserId })
        .where(and(eq(invitations.id, invitation.id), eq(invitations.status, 'pending')));
    });
  }
}
