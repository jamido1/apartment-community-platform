import { Injectable, NotFoundException } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import { DatabaseService } from '@/db/database.service';
import {
  residentInvitations,
  residentMemberships,
  units,
  users,
  type NewResidentInvitation,
  type NewResidentMembership,
  type ResidentMembership,
} from '@/db/schema';

export interface ResidentRow {
  membership: ResidentMembership;
  user: { id: string; name: string; email: string; phone: string | null } | null;
  unitNumber: string | null;
  inviteeEmail: string | null;
  inviteeName: string | null;
}

@Injectable()
export class ResidentsRepository {
  constructor(private readonly db: DatabaseService) {}

  async findAll(
    propertyId: string,
    opts: { status?: string; search?: string; page: number; limit: number },
  ): Promise<ResidentRow[]> {
    return this.db.withTenantContext(async (tx) => {
      const conditions = [eq(residentMemberships.propertyId, propertyId)];

      if (opts.status) {
        conditions.push(eq(residentMemberships.status, opts.status));
      }

      const rows = await tx
        .select({
          membership: residentMemberships,
          user: {
            id: users.id,
            name: users.name,
            email: users.email,
            phone: users.phone,
          },
          unitNumber: units.unitNumber,
          inviteeEmail: residentInvitations.inviteeEmail,
          inviteeName: residentInvitations.inviteeName,
        })
        .from(residentMemberships)
        .leftJoin(users, eq(users.id, residentMemberships.userId))
        .leftJoin(units, eq(units.id, residentMemberships.unitId))
        .leftJoin(
          residentInvitations,
          eq(residentInvitations.id, residentMemberships.invitationId),
        )
        .where(and(...conditions))
        .orderBy(residentMemberships.invitedAt)
        .limit(opts.limit)
        .offset((opts.page - 1) * opts.limit);

      if (!opts.search) return rows;

      const term = opts.search.toLowerCase();
      return rows.filter((r) => {
        const name = (r.user?.name ?? r.inviteeName ?? '').toLowerCase();
        const email = (r.user?.email ?? r.inviteeEmail ?? '').toLowerCase();
        return name.includes(term) || email.includes(term);
      });
    });
  }

  async findByIdForProperty(
    membershipId: string,
    propertyId: string,
  ): Promise<ResidentRow> {
    const [row] = await this.db.withTenantContext(async (tx) =>
      tx
        .select({
          membership: residentMemberships,
          user: {
            id: users.id,
            name: users.name,
            email: users.email,
            phone: users.phone,
          },
          unitNumber: units.unitNumber,
          inviteeEmail: residentInvitations.inviteeEmail,
          inviteeName: residentInvitations.inviteeName,
        })
        .from(residentMemberships)
        .leftJoin(users, eq(users.id, residentMemberships.userId))
        .leftJoin(units, eq(units.id, residentMemberships.unitId))
        .leftJoin(
          residentInvitations,
          eq(residentInvitations.id, residentMemberships.invitationId),
        )
        .where(
          and(
            eq(residentMemberships.id, membershipId),
            eq(residentMemberships.propertyId, propertyId),
          ),
        )
        .limit(1),
    );
    if (!row) throw new NotFoundException('Resident not found');
    return row;
  }

  async createMembership(data: NewResidentMembership): Promise<ResidentMembership> {
    const [m] = await this.db.withTenantContext((tx) =>
      tx.insert(residentMemberships).values(data).returning(),
    );
    return m!;
  }

  async getMembershipById(id: string): Promise<ResidentMembership | null> {
    const [m] = await this.db.withTenantContext((tx) =>
      tx
        .select()
        .from(residentMemberships)
        .where(eq(residentMemberships.id, id))
        .limit(1),
    );
    return m ?? null;
  }

  async markMovedOut(membershipId: string, graceUntil: Date): Promise<void> {
    await this.db.withTenantContext((tx) =>
      tx
        .update(residentMemberships)
        .set({
          status: 'moved_out',
          moveOutGraceUntil: graceUntil,
          deactivatedAt: new Date(),
        })
        .where(eq(residentMemberships.id, membershipId)),
    );
  }

  /** Used by the Inngest grace-period cron. Runs with migrator credentials (bypasses RLS). */
  async revokeExpiredGracePeriods(db: DatabaseService['db']): Promise<number> {
    const result = await db
      .update(residentMemberships)
      .set({ status: 'revoked', deactivatedAt: new Date() })
      .where(
        and(
          eq(residentMemberships.status, 'moved_out'),
          sql`${residentMemberships.moveOutGraceUntil} < now()`,
        ),
      )
      .returning({ id: residentMemberships.id });
    return result.length;
  }

  async createResidentInvitation(data: NewResidentInvitation) {
    const [inv] = await this.db.withTenantContext((tx) =>
      tx.insert(residentInvitations).values(data).returning(),
    );
    return inv!;
  }

  async findActiveInvitationForMembership(
    membershipId: string,
  ) {
    const [m] = await this.db.withTenantContext((tx) =>
      tx
        .select()
        .from(residentMemberships)
        .where(eq(residentMemberships.id, membershipId))
        .limit(1),
    );
    if (!m?.invitationId) return null;

    const [inv] = await this.db.withTenantContext((tx) =>
      tx
        .select()
        .from(residentInvitations)
        .where(
          and(
            eq(residentInvitations.id, m.invitationId!),
            eq(residentInvitations.status, 'pending'),
          ),
        )
        .limit(1),
    );
    return inv ?? null;
  }

  async linkInvitationToMembership(membershipId: string, invitationId: string): Promise<void> {
    await this.db.withTenantContext((tx) =>
      tx
        .update(residentMemberships)
        .set({ invitationId })
        .where(eq(residentMemberships.id, membershipId)),
    );
  }
}
