import { Injectable } from '@nestjs/common';
import { and, desc, eq, getTableColumns, inArray, isNull, lte, sql } from 'drizzle-orm';
import { DatabaseService, type DrizzleDB } from '@/db/database.service';
import {
  announcementBroadcasts,
  announcementUnitTargets,
  announcements,
  notificationDeliveries,
  residentMemberships,
  units,
  users,
  type AnnouncementBroadcast,
  type Announcement,
  type NewAnnouncementBroadcast,
  type NewAnnouncement,
} from '@/db/schema';

export interface ResidentRecipient {
  userId: string;
  status: string;
  email: string | null;
  phone: string | null;
  name: string;
}

export interface BroadcastWithAnnouncements extends AnnouncementBroadcast {
  announcements: Announcement[];
}

@Injectable()
export class AnnouncementsRepository {
  constructor(private readonly db: DatabaseService) {}

  // Sets org context for Inngest job methods that receive organizationId in their event payload
  private withOrgContext<T>(
    organizationId: string,
    callback: (tx: DrizzleDB) => Promise<T>,
  ): Promise<T> {
    return this.db.db.transaction(async (tx) => {
      await tx.execute(
        sql`SELECT set_config('app.current_org_id', ${organizationId}, true),
                   set_config('app.current_user_id', '', true)`,
      );
      return callback(tx as unknown as DrizzleDB);
    });
  }

  // ── PM-facing (withTenantContext) ─────────────────────────────────────────────

  async createBroadcast(data: NewAnnouncementBroadcast): Promise<AnnouncementBroadcast> {
    const [row] = await this.db.withTenantContext((tx) =>
      tx.insert(announcementBroadcasts).values(data).returning(),
    );
    return row!;
  }

  async createAnnouncementBatch(items: NewAnnouncement[]): Promise<Announcement[]> {
    return this.db.withTenantContext((tx) =>
      tx.insert(announcements).values(items).returning(),
    );
  }

  async insertUnitTargets(announcementId: string, unitIds: string[]): Promise<void> {
    if (!unitIds.length) return;
    await this.db.withTenantContext((tx) =>
      tx
        .insert(announcementUnitTargets)
        .values(unitIds.map((unitId) => ({ announcementId, unitId })))
        .onConflictDoNothing(),
    );
  }

  async findBroadcastById(broadcastId: string): Promise<AnnouncementBroadcast | null> {
    const [row] = await this.db.withTenantContext((tx) =>
      tx
        .select()
        .from(announcementBroadcasts)
        .where(eq(announcementBroadcasts.id, broadcastId))
        .limit(1),
    );
    return row ?? null;
  }

  async listBroadcasts(opts: {
    status?: string;
    page: number;
    limit: number;
  }): Promise<AnnouncementBroadcast[]> {
    return this.db.withTenantContext((tx) => {
      const conditions = opts.status
        ? [eq(announcementBroadcasts.status, opts.status)]
        : [];
      return tx
        .select()
        .from(announcementBroadcasts)
        .where(conditions.length ? and(...conditions) : undefined)
        .orderBy(desc(announcementBroadcasts.createdAt))
        .limit(opts.limit)
        .offset((opts.page - 1) * opts.limit);
    });
  }

  /** Returns only broadcasts that have an announcement row targeting this specific property. */
  async listBroadcastsForProperty(
    propertyId: string,
    opts: { status?: string; page: number; limit: number },
  ): Promise<AnnouncementBroadcast[]> {
    return this.db.withTenantContext((tx) => {
      const conditions = [eq(announcements.propertyId, propertyId)];
      if (opts.status) conditions.push(eq(announcementBroadcasts.status, opts.status));
      return tx
        .selectDistinct(getTableColumns(announcementBroadcasts))
        .from(announcementBroadcasts)
        .innerJoin(announcements, eq(announcements.broadcastId, announcementBroadcasts.id))
        .where(and(...conditions))
        .orderBy(desc(announcementBroadcasts.createdAt))
        .limit(opts.limit)
        .offset((opts.page - 1) * opts.limit);
    });
  }

  async cancelBroadcast(broadcastId: string): Promise<void> {
    await this.db.withTenantContext(async (tx) => {
      await tx
        .update(announcementBroadcasts)
        .set({ status: 'canceled', updatedAt: new Date() })
        .where(eq(announcementBroadcasts.id, broadcastId));
      await tx
        .update(announcements)
        .set({ status: 'canceled', updatedAt: new Date() })
        .where(eq(announcements.broadcastId, broadcastId));
    });
  }

  /**
   * Atomically transitions a draft broadcast → sending (PM immediate-send path).
   * Returns true if this caller claimed it; false if already claimed by a concurrent request.
   */
  async claimBroadcastForSend(broadcastId: string): Promise<boolean> {
    return this.db.withTenantContext(async (tx) => {
      const [row] = await tx
        .update(announcementBroadcasts)
        .set({ status: 'sending', updatedAt: new Date() })
        .where(
          and(
            eq(announcementBroadcasts.id, broadcastId),
            eq(announcementBroadcasts.status, 'draft'),
          ),
        )
        .returning({ id: announcementBroadcasts.id });
      if (!row) return false;
      await tx
        .update(announcements)
        .set({ status: 'sending', updatedAt: new Date() })
        .where(eq(announcements.broadcastId, broadcastId));
      return true;
    });
  }

  /**
   * Atomically transitions a draft broadcast → scheduled (PM schedule path).
   * Returns true if this caller claimed it; false if already claimed by a concurrent request.
   */
  async claimBroadcastForSchedule(broadcastId: string, scheduledFor: Date): Promise<boolean> {
    return this.db.withTenantContext(async (tx) => {
      const [row] = await tx
        .update(announcementBroadcasts)
        .set({ status: 'scheduled', scheduledFor, updatedAt: new Date() })
        .where(
          and(
            eq(announcementBroadcasts.id, broadcastId),
            eq(announcementBroadcasts.status, 'draft'),
          ),
        )
        .returning({ id: announcementBroadcasts.id });
      if (!row) return false;
      await tx
        .update(announcements)
        .set({ status: 'scheduled', updatedAt: new Date() })
        .where(eq(announcements.broadcastId, broadcastId));
      return true;
    });
  }

  async getDeliveryStats(broadcastId: string): Promise<{
    sent: number;
    failed: number;
    skipped: number;
    pending: number;
    read: number;
  }> {
    const rows = await this.db.withTenantContext((tx) =>
      tx.execute(sql`
        SELECT
          COUNT(*) FILTER (WHERE status = 'sent')         AS sent,
          COUNT(*) FILTER (WHERE status = 'failed')       AS failed,
          COUNT(*) FILTER (WHERE status = 'skipped')      AS skipped,
          COUNT(*) FILTER (WHERE status = 'pending')      AS pending,
          COUNT(*) FILTER (WHERE read_at IS NOT NULL)     AS "read"
        FROM notification_deliveries
        WHERE context_type = 'announcement'
          AND context_id = ${broadcastId}::uuid
      `),
    );
    const row = (rows as unknown[])[0] as Record<string, unknown> | undefined;
    return {
      sent:    Number(row?.sent    ?? 0),
      failed:  Number(row?.failed  ?? 0),
      skipped: Number(row?.skipped ?? 0),
      pending: Number(row?.pending ?? 0),
      read:    Number(row?.read    ?? 0),
    };
  }

  // ── Resident-facing (withResidentContext) ─────────────────────────────────────

  async markRead(broadcastId: string, userId: string): Promise<void> {
    await this.db.withResidentContext(userId, (tx) =>
      tx
        .update(notificationDeliveries)
        .set({ readAt: new Date() })
        .where(
          and(
            eq(notificationDeliveries.userId, userId),
            eq(notificationDeliveries.contextType, 'announcement'),
            eq(notificationDeliveries.contextId, broadcastId),
            isNull(notificationDeliveries.readAt),
          ),
        ),
    );
  }

  // ── Inngest-facing (withOrgContext / db.db direct) ────────────────────────────

  /** Loads full broadcast + per-property announcements for the send job. */
  async findBroadcastWithAnnouncements(
    broadcastId: string,
    organizationId: string,
  ): Promise<BroadcastWithAnnouncements | null> {
    return this.withOrgContext(organizationId, async (tx) => {
      const [broadcast] = await tx
        .select()
        .from(announcementBroadcasts)
        .where(eq(announcementBroadcasts.id, broadcastId))
        .limit(1);
      if (!broadcast) return null;

      const propertyAnnouncements = await tx
        .select()
        .from(announcements)
        .where(eq(announcements.broadcastId, broadcastId));

      return { ...broadcast, announcements: propertyAnnouncements };
    });
  }

  /**
   * Resolves recipients for all property-level announcements in a broadcast in 3 queries
   * instead of N*4 (one batch for unit targets, one for building units, one for all
   * property-wide residents). Unit/building-filtered announcements still require one
   * membership query each since their unit sets differ.
   */
  async findAllRecipientsForBroadcast(
    propertyAnnouncements: Announcement[],
    organizationId: string,
  ): Promise<Map<string, ResidentRecipient[]>> {
    if (!propertyAnnouncements.length) return new Map();

    return this.withOrgContext(organizationId, async (tx) => {
      const annIds = propertyAnnouncements.map((a) => a.id);

      // 1. Load all unit targets for all announcements in one query
      const allUnitTargets = await tx
        .select({
          announcementId: announcementUnitTargets.announcementId,
          unitId: announcementUnitTargets.unitId,
        })
        .from(announcementUnitTargets)
        .where(inArray(announcementUnitTargets.announcementId, annIds));

      const unitTargetsByAnn = new Map<string, string[]>();
      for (const t of allUnitTargets) {
        const list = unitTargetsByAnn.get(t.announcementId) ?? [];
        list.push(t.unitId);
        unitTargetsByAnn.set(t.announcementId, list);
      }

      // 2. For building-scoped announcements (no explicit unit targets), batch-load units
      const buildingAnns = propertyAnnouncements.filter(
        (a) => a.buildingId && !unitTargetsByAnn.has(a.id),
      );
      const unitsByBuilding = new Map<string, string[]>();
      if (buildingAnns.length) {
        const buildingIds = [...new Set(buildingAnns.map((a) => a.buildingId!))];
        const buildingUnits = await tx
          .select({ id: units.id, buildingId: units.buildingId })
          .from(units)
          .where(inArray(units.buildingId, buildingIds));
        for (const u of buildingUnits) {
          const list = unitsByBuilding.get(u.buildingId!) ?? [];
          list.push(u.id);
          unitsByBuilding.set(u.buildingId!, list);
        }
      }

      const result = new Map<string, ResidentRecipient[]>();

      // 3. Property-wide announcements: one batched query across all properties
      const propertyWideAnns = propertyAnnouncements.filter((a) => {
        if (unitTargetsByAnn.get(a.id)?.length) return false;
        if (a.buildingId) return false;
        return true;
      });

      if (propertyWideAnns.length) {
        const propIds = propertyWideAnns.map((a) => a.propertyId);
        const rows = await tx
          .select({
            propertyId: residentMemberships.propertyId,
            userId: residentMemberships.userId,
            status: residentMemberships.status,
            inviteeEmail: residentMemberships.inviteeEmail,
            inviteePhone: residentMemberships.inviteePhone,
            inviteeName: residentMemberships.inviteeName,
            userEmail: users.email,
            userPhone: users.phone,
            userName: users.name,
          })
          .from(residentMemberships)
          .leftJoin(users, eq(users.id, residentMemberships.userId))
          .where(
            and(
              inArray(residentMemberships.propertyId, propIds),
              inArray(residentMemberships.status, ['active', 'invited']),
            ),
          );

        const byProperty = new Map<string, typeof rows>();
        for (const row of rows) {
          const list = byProperty.get(row.propertyId) ?? [];
          list.push(row);
          byProperty.set(row.propertyId, list);
        }

        for (const ann of propertyWideAnns) {
          result.set(ann.id, (byProperty.get(ann.propertyId) ?? []).map(this.mapRecipient));
        }
      }

      // 4. Unit/building-filtered announcements: one membership query each
      const targetedAnns = propertyAnnouncements.filter((a) => !propertyWideAnns.includes(a));

      for (const ann of targetedAnns) {
        const unitTargets = unitTargetsByAnn.get(ann.id);
        let unitIdFilter: string[] | null = null;

        if (unitTargets?.length) {
          unitIdFilter = unitTargets;
        } else if (ann.buildingId) {
          unitIdFilter = unitsByBuilding.get(ann.buildingId) ?? [];
        }

        if (unitIdFilter !== null && !unitIdFilter.length) {
          result.set(ann.id, []);
          continue;
        }

        const rows = await tx
          .select({
            propertyId: residentMemberships.propertyId,
            userId: residentMemberships.userId,
            status: residentMemberships.status,
            inviteeEmail: residentMemberships.inviteeEmail,
            inviteePhone: residentMemberships.inviteePhone,
            inviteeName: residentMemberships.inviteeName,
            userEmail: users.email,
            userPhone: users.phone,
            userName: users.name,
          })
          .from(residentMemberships)
          .leftJoin(users, eq(users.id, residentMemberships.userId))
          .where(
            and(
              eq(residentMemberships.propertyId, ann.propertyId),
              inArray(residentMemberships.status, ['active', 'invited']),
              ...(unitIdFilter ? [inArray(residentMemberships.unitId!, unitIdFilter)] : []),
            ),
          );

        result.set(ann.id, rows.map(this.mapRecipient));
      }

      return result;
    });
  }

  private mapRecipient(r: {
    userId: string;
    status: string;
    inviteeEmail: string | null;
    inviteePhone: string | null;
    inviteeName: string;
    userEmail: string | null;
    userPhone: string | null;
    userName: string | null;
  }): ResidentRecipient {
    return {
      userId: r.userId,
      status: r.status,
      email: r.status === 'active' ? (r.userEmail ?? null) : r.inviteeEmail,
      phone: r.status === 'active' ? (r.userPhone ?? null) : r.inviteePhone,
      name: r.status === 'active' ? (r.userName ?? '') : (r.inviteeName ?? ''),
    };
  }

  async markBroadcastSent(broadcastId: string): Promise<void> {
    await this.db.db
      .update(announcementBroadcasts)
      .set({ status: 'sent', sentAt: new Date(), updatedAt: new Date() })
      .where(eq(announcementBroadcasts.id, broadcastId));
    await this.db.db
      .update(announcements)
      .set({ status: 'sent', sentAt: new Date(), updatedAt: new Date() })
      .where(eq(announcements.broadcastId, broadcastId));
  }

  // ── Scheduler-facing (atomic claim via UPDATE ... RETURNING) ──────────────────

  /**
   * Atomically claims all scheduled broadcasts that are due and marks them 'sending'.
   * Also marks their per-property announcements 'sending' in the same transaction.
   * Returns id + organizationId for each claimed broadcast so the caller can emit send events.
   */
  async findDueForSend(): Promise<Array<{ id: string; organizationId: string }>> {
    return this.db.db.transaction(async (tx) => {
      const rows = await tx
        .update(announcementBroadcasts)
        .set({ status: 'sending', updatedAt: new Date() })
        .where(
          and(
            eq(announcementBroadcasts.status, 'scheduled'),
            lte(announcementBroadcasts.scheduledFor, new Date()),
          ),
        )
        .returning({
          id: announcementBroadcasts.id,
          organizationId: announcementBroadcasts.organizationId,
        });

      if (rows.length > 0) {
        await tx
          .update(announcements)
          .set({ status: 'sending', updatedAt: new Date() })
          .where(inArray(announcements.broadcastId, rows.map((r) => r.id)));
      }

      return rows;
    });
  }
}
