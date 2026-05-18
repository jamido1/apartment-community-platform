import { Injectable } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import { DatabaseService } from '@/db/database.service';
import {
  notificationPreferences,
  organizationMemberships,
  residentInvitations,
  residentMemberships,
  userProfiles,
  users,
  type NewResidentInvitation,
  type ResidentInvitation,
  type User,
} from '@/db/schema';

@Injectable()
export class ResidentInvitationsRepository {
  constructor(private readonly db: DatabaseService) {}

  async create(data: NewResidentInvitation): Promise<ResidentInvitation> {
    const [inv] = await this.db.withTenantContext((tx) =>
      tx.insert(residentInvitations).values(data).returning(),
    );
    return inv!;
  }

  async findByToken(token: string): Promise<ResidentInvitation | null> {
    // Open path: set org_id = '' to satisfy the ri_select open-path policy clause.
    const [inv] = await this.db.db.transaction(async (tx) => {
      await tx.execute(sql`SELECT set_config('app.current_org_id', '', true)`);
      return tx.select().from(residentInvitations).where(eq(residentInvitations.token, token)).limit(1);
    });
    return inv ?? null;
  }

  async findById(id: string): Promise<ResidentInvitation | null> {
    const [inv] = await this.db.withTenantContext((tx) =>
      tx.select().from(residentInvitations).where(eq(residentInvitations.id, id)).limit(1),
    );
    return inv ?? null;
  }

  async updateStatus(id: string, status: 'revoked' | 'expired'): Promise<void> {
    await this.db.withTenantContext((tx) =>
      tx.update(residentInvitations).set({ status }).where(eq(residentInvitations.id, id)),
    );
  }

  async markSent(id: string, channels: string[]): Promise<void> {
    await this.db.withTenantContext((tx) =>
      tx
        .update(residentInvitations)
        .set({ sentVia: channels })
        .where(eq(residentInvitations.id, id)),
    );
  }

  /** Finds the resident_memberships row linked to a specific invitation. */
  async findMembershipByInvitationId(invitationId: string, organizationId: string) {
    // Use org context so rm_select policy allows the read.
    const [m] = await this.db.db.transaction(async (tx) => {
      await tx.execute(sql`SELECT set_config('app.current_org_id', ${organizationId}, true)`);
      return tx.select().from(residentMemberships)
        .where(eq(residentMemberships.invitationId, invitationId)).limit(1);
    });
    return m ?? null;
  }

  async findUserByClerkId(clerkId: string): Promise<User | null> {
    const [user] = await this.db.db
      .select()
      .from(users)
      .where(eq(users.clerkId, clerkId))
      .limit(1);
    return user ?? null;
  }

  /**
   * Atomically accepts the invitation:
   * - adds organization_memberships (resident role)
   * - updates resident_memberships status → active
   * - creates user_profiles if missing
   * - creates notification_preferences with defaults
   * - marks the invitation as accepted
   *
   * Runs outside tenant context because the accepting user doesn't have org context yet.
   */
  async acceptTransaction(
    invitation: ResidentInvitation,
    membershipId: string,
    acceptingUserId: string,
  ): Promise<void> {
    await this.db.db.transaction(async (tx) => {
      await tx.execute(sql`
        SELECT set_config('app.current_org_id', ${invitation.organizationId}, true),
               set_config('app.current_user_id', ${acceptingUserId}, true)
      `);

      // org membership (role = resident)
      await tx
        .insert(organizationMemberships)
        .values({
          userId: acceptingUserId,
          organizationId: invitation.organizationId,
          orgRole: 'resident',
        })
        .onConflictDoUpdate({
          target: [organizationMemberships.userId, organizationMemberships.organizationId],
          set: { orgRole: 'resident', status: 'active' },
        });

      // activate the resident_memberships row
      await tx
        .update(residentMemberships)
        .set({ status: 'active', activatedAt: new Date(), userId: acceptingUserId })
        .where(
          and(
            eq(residentMemberships.id, membershipId),
            eq(residentMemberships.status, 'invited'),
          ),
        );

      // upsert user_profiles; also set active membership pointer
      await tx
        .insert(userProfiles)
        .values({
          userId: acceptingUserId,
          activeResidentMembershipId: membershipId,
        })
        .onConflictDoUpdate({
          target: userProfiles.userId,
          set: { activeResidentMembershipId: membershipId, updatedAt: new Date() },
        });

      // default notification preferences (push + email on, SMS off)
      await tx
        .insert(notificationPreferences)
        .values({
          organizationId: invitation.organizationId,
          userId: acceptingUserId,
          propertyId: invitation.propertyId,
        })
        .onConflictDoNothing();

      // mark invitation accepted
      await tx
        .update(residentInvitations)
        .set({
          status: 'accepted',
          acceptedAt: new Date(),
          acceptedByUserId: acceptingUserId,
        })
        .where(
          and(
            eq(residentInvitations.id, invitation.id),
            eq(residentInvitations.status, 'pending'),
          ),
        );

      // update sent_via to include which channel was used (idempotent)
      await tx.execute(
        sql`UPDATE resident_invitations
            SET sent_via = array_append(sent_via, 'link')
            WHERE id = ${invitation.id}
              AND NOT ('link' = ANY(sent_via))`,
      );
    });
  }
}
