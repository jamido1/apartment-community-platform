import { Injectable } from '@nestjs/common';
import { and, avg, count, desc, eq, gt, isNull, lt, or, sql } from 'drizzle-orm';
import { DatabaseService } from '@/db/database.service';
import {
  listings,
  listingCategories,
  listingImages,
  listingReports,
  listingTransactions,
  ratings,
  marketplaceUserBans,
  prohibitedItemsAcknowledgments,
  residentMemberships,
  type Listing,
  type NewListing,
  type ListingCategory,
  type ListingImage,
  type ListingReport,
  type NewListingReport,
  type ListingTransaction,
  type NewListingTransaction,
  type Rating,
  type NewRating,
  type MarketplaceUserBan,
  type NewMarketplaceUserBan,
  type ProhibitedItemsAcknowledgment,
} from '@/db/schema';
import type { ListingQueryDto } from './dto/listing.dto';
import type { ListingReportQueryDto } from './dto/report.dto';
import type { TransactionQueryDto } from './dto/transaction.dto';

export interface RatingStats {
  avgStars: number | null;
  transactionCount: number;
}

@Injectable()
export class MarketplaceRepository {
  constructor(private readonly db: DatabaseService) {}

  // ── Resident membership + org resolution ─────────────────────────────────────
  //
  // The Feature 1 `properties_select` RLS uses `current_setting(...)::uuid` without NULLIF,
  // so querying `properties` in a resident context (org_id='') causes a UUID cast error.
  // Instead, resolve the org via `resident_memberships`, whose rm_select policy uses the
  // safe NULLIF pattern.  This also validates active membership in a single round-trip.

  async findResidentOrgId(userId: string, propertyId: string): Promise<string | null> {
    const [row] = await this.db.withResidentContext(userId, (tx) =>
      tx
        .select({ organizationId: residentMemberships.organizationId })
        .from(residentMemberships)
        .where(
          and(
            eq(residentMemberships.userId, userId),
            eq(residentMemberships.propertyId, propertyId),
            eq(residentMemberships.status, 'active'),
          ),
        )
        .limit(1),
    );
    return row?.organizationId ?? null;
  }

  // ── Categories ────────────────────────────────────────────────────────────────

  async listCategories(): Promise<ListingCategory[]> {
    return this.db.db.select().from(listingCategories);
  }

  // ── Active ban check ──────────────────────────────────────────────────────────

  async findActiveBan(orgId: string, userId: string): Promise<MarketplaceUserBan | null> {
    const now = new Date();
    const [row] = await this.db.withOrgContext(orgId, userId, (tx) =>
      tx
        .select()
        .from(marketplaceUserBans)
        .where(
          and(
            eq(marketplaceUserBans.organizationId, orgId),
            eq(marketplaceUserBans.bannedUserId, userId),
            or(
              isNull(marketplaceUserBans.expiresAt),
              gt(marketplaceUserBans.expiresAt, now),
            ),
          ),
        )
        .limit(1),
    );
    return row ?? null;
  }

  async findBanById(banId: string): Promise<MarketplaceUserBan | null> {
    const [row] = await this.db.withTenantContext((tx) =>
      tx
        .select()
        .from(marketplaceUserBans)
        .where(eq(marketplaceUserBans.id, banId))
        .limit(1),
    );
    return row ?? null;
  }

  // ── Prohibited items acknowledgment ───────────────────────────────────────────

  async findAcknowledgment(userId: string, propertyId: string): Promise<ProhibitedItemsAcknowledgment | null> {
    const [row] = await this.db.withResidentContext(userId, (tx) =>
      tx
        .select()
        .from(prohibitedItemsAcknowledgments)
        .where(
          and(
            eq(prohibitedItemsAcknowledgments.userId, userId),
            eq(prohibitedItemsAcknowledgments.propertyId, propertyId),
          ),
        )
        .limit(1),
    );
    return row ?? null;
  }

  async upsertAcknowledgment(userId: string, propertyId: string, version: number): Promise<void> {
    await this.db.withResidentContext(userId, (tx) =>
      tx
        .insert(prohibitedItemsAcknowledgments)
        .values({ userId, propertyId, version, acknowledgedAt: new Date() })
        .onConflictDoUpdate({
          target: [prohibitedItemsAcknowledgments.userId, prohibitedItemsAcknowledgments.propertyId],
          set: { version, acknowledgedAt: new Date() },
        }),
    );
  }

  // ── Listings ──────────────────────────────────────────────────────────────────

  async createListing(orgId: string, userId: string, data: NewListing): Promise<Listing> {
    const [row] = await this.db.withOrgContext(orgId, userId, (tx) =>
      tx.insert(listings).values(data).returning(),
    );
    return row!;
  }

  async findListingById(listingId: string): Promise<Listing | null> {
    const [row] = await this.db.withTenantContext((tx) =>
      tx
        .select()
        .from(listings)
        .where(eq(listings.id, listingId))
        .limit(1),
    );
    return row ?? null;
  }

  async listListingsForResident(userId: string, query: ListingQueryDto): Promise<Listing[]> {
    return this.db.withResidentContext(userId, (tx) => {
      const requestedStatus = query.status ?? 'active';
      const conds = [eq(listings.status, requestedStatus)];
      if (query.propertyId) conds.push(eq(listings.propertyId, query.propertyId));
      if (query.categoryId) conds.push(eq(listings.categoryId, query.categoryId));
      if (query.type)       conds.push(eq(listings.type, query.type));
      // When showing active listings, exclude past-expiry rows even if the Inngest
      // expire-listings cron hasn't swept them yet — cron becomes cleanup, not correctness.
      if (requestedStatus === 'active') {
        conds.push(or(isNull(listings.expiresAt), gt(listings.expiresAt, new Date()))!);
      }
      return tx
        .select()
        .from(listings)
        .where(and(...conds))
        .orderBy(desc(listings.createdAt))
        .limit(query.limit)
        .offset((query.page - 1) * query.limit);
    });
  }

  async listListingsForPm(query: ListingQueryDto): Promise<Listing[]> {
    return this.db.withTenantContext((tx) => {
      const conds = [];
      if (query.propertyId) conds.push(eq(listings.propertyId, query.propertyId));
      if (query.categoryId) conds.push(eq(listings.categoryId, query.categoryId));
      if (query.type)       conds.push(eq(listings.type, query.type));
      if (query.status)     conds.push(eq(listings.status, query.status));
      return tx
        .select()
        .from(listings)
        .where(conds.length ? and(...conds) : undefined)
        .orderBy(desc(listings.createdAt))
        .limit(query.limit)
        .offset((query.page - 1) * query.limit);
    });
  }

  async updateListing(listingId: string, userId: string, data: Partial<NewListing>): Promise<Listing | null> {
    const [row] = await this.db.withResidentContext(userId, (tx) =>
      tx
        .update(listings)
        .set({ ...data, updatedAt: new Date() })
        .where(
          and(
            eq(listings.id, listingId),
            eq(listings.sellerUserId, userId),
          ),
        )
        .returning(),
    );
    return row ?? null;
  }

  async updateListingAsPm(listingId: string, data: Partial<NewListing>): Promise<Listing | null> {
    const [row] = await this.db.withTenantContext((tx) =>
      tx
        .update(listings)
        .set({ ...data, updatedAt: new Date() })
        .where(eq(listings.id, listingId))
        .returning(),
    );
    return row ?? null;
  }

  async expireListings(before: Date): Promise<number> {
    const rows = await this.db.withSystemContext((tx) =>
      tx
        .update(listings)
        .set({ status: 'expired', updatedAt: new Date() })
        .where(
          and(
            eq(listings.status, 'active'),
            lt(listings.expiresAt, before),
          ),
        )
        .returning({ id: listings.id }),
    );
    return rows.length;
  }

  // ── Listing images ────────────────────────────────────────────────────────────

  async replaceImages(orgId: string, userId: string, listingId: string, imageKeys: string[]): Promise<ListingImage[]> {
    return this.db.withOrgContext(orgId, userId, async (tx) => {
      await tx.delete(listingImages).where(eq(listingImages.listingId, listingId));
      const values = imageKeys.map((key, i) => ({ listingId, imageKey: key, position: i }));
      return tx.insert(listingImages).values(values).returning();
    });
  }

  async listImages(listingId: string): Promise<ListingImage[]> {
    return this.db.withTenantContext((tx) =>
      tx
        .select()
        .from(listingImages)
        .where(eq(listingImages.listingId, listingId))
        .orderBy(listingImages.position),
    );
  }

  async deleteImages(orgId: string, userId: string, listingId: string): Promise<void> {
    await this.db.withOrgContext(orgId, userId, (tx) =>
      tx.delete(listingImages).where(eq(listingImages.listingId, listingId)),
    );
  }

  // ── Listing reports ───────────────────────────────────────────────────────────

  async createReport(orgId: string, userId: string, data: NewListingReport): Promise<ListingReport> {
    const [row] = await this.db.withOrgContext(orgId, userId, (tx) =>
      tx.insert(listingReports).values(data).returning(),
    );
    return row!;
  }

  async findReportById(reportId: string): Promise<ListingReport | null> {
    const [row] = await this.db.withTenantContext((tx) =>
      tx
        .select()
        .from(listingReports)
        .where(eq(listingReports.id, reportId))
        .limit(1),
    );
    return row ?? null;
  }

  async listReports(query: ListingReportQueryDto): Promise<ListingReport[]> {
    return this.db.withTenantContext((tx) => {
      const conds = [];
      if (query.propertyId) conds.push(eq(listingReports.propertyId, query.propertyId));
      if (query.status)     conds.push(eq(listingReports.status, query.status));
      return tx
        .select()
        .from(listingReports)
        .where(conds.length ? and(...conds) : undefined)
        .orderBy(desc(listingReports.createdAt))
        .limit(query.limit)
        .offset((query.page - 1) * query.limit);
    });
  }

  async updateReport(
    reportId: string,
    reviewerUserId: string,
    status: 'reviewed' | 'dismissed',
  ): Promise<ListingReport | null> {
    const [row] = await this.db.withTenantContext((tx) =>
      tx
        .update(listingReports)
        .set({ status, reviewedByUserId: reviewerUserId, reviewedAt: new Date() })
        .where(eq(listingReports.id, reportId))
        .returning(),
    );
    return row ?? null;
  }

  // ── Transactions ──────────────────────────────────────────────────────────────

  async createTransaction(orgId: string, userId: string, data: NewListingTransaction): Promise<ListingTransaction> {
    const [row] = await this.db.withOrgContext(orgId, userId, (tx) =>
      tx.insert(listingTransactions).values(data).returning(),
    );
    return row!;
  }

  async findTransactionById(transactionId: string): Promise<ListingTransaction | null> {
    const [row] = await this.db.withTenantContext((tx) =>
      tx
        .select()
        .from(listingTransactions)
        .where(eq(listingTransactions.id, transactionId))
        .limit(1),
    );
    return row ?? null;
  }

  async listTransactionsForResident(userId: string, query: TransactionQueryDto): Promise<ListingTransaction[]> {
    return this.db.withResidentContext(userId, (tx) => {
      let cond;
      if (query.role === 'buyer') {
        cond = eq(listingTransactions.buyerUserId, userId);
      } else if (query.role === 'seller') {
        cond = eq(listingTransactions.sellerUserId, userId);
      } else {
        cond = or(
          eq(listingTransactions.buyerUserId, userId),
          eq(listingTransactions.sellerUserId, userId),
        );
      }
      return tx
        .select()
        .from(listingTransactions)
        .where(cond)
        .orderBy(desc(listingTransactions.createdAt))
        .limit(query.limit)
        .offset((query.page - 1) * query.limit);
    });
  }

  async updateTransactionStatus(
    transactionId: string,
    userId: string,
    status: 'completed' | 'canceled',
  ): Promise<ListingTransaction | null> {
    const [row] = await this.db.withResidentContext(userId, (tx) =>
      tx
        .update(listingTransactions)
        .set({ status, updatedAt: new Date() })
        .where(
          and(
            eq(listingTransactions.id, transactionId),
            or(
              eq(listingTransactions.buyerUserId, userId),
              eq(listingTransactions.sellerUserId, userId),
            ),
          ),
        )
        .returning(),
    );
    return row ?? null;
  }

  // ── Ratings ───────────────────────────────────────────────────────────────────

  async createRating(orgId: string, userId: string, data: NewRating): Promise<Rating> {
    const [row] = await this.db.withOrgContext(orgId, userId, (tx) =>
      tx.insert(ratings).values(data).returning(),
    );
    return row!;
  }

  /**
   * Public aggregate stats for a user — does not expose individual rows or comments.
   * Computed via GROUP BY so RLS row-level restrictions don't limit it.
   */
  async getRatingStats(ratedUserId: string): Promise<RatingStats> {
    // Use withResidentContext so FORCE RLS rating_select_resident policy matches rows
    // where rated_user_id = current_setting('app.current_user_id').
    const [row] = await this.db.withResidentContext(ratedUserId, (tx) =>
      tx
        .select({
          avgStars:         avg(ratings.stars),
          transactionCount: count(ratings.id),
        })
        .from(ratings)
        .where(eq(ratings.ratedUserId, ratedUserId)),
    );
    return {
      avgStars:         row?.avgStars != null ? Number(row.avgStars) : null,
      transactionCount: Number(row?.transactionCount ?? 0),
    };
  }

  async findRating(transactionId: string, raterUserId: string): Promise<Rating | null> {
    // withResidentContext so RLS policy admits the rater's own rating rows
    const [row] = await this.db.withResidentContext(raterUserId, (tx) =>
      tx
        .select()
        .from(ratings)
        .where(
          and(
            eq(ratings.transactionId, transactionId),
            eq(ratings.raterUserId, raterUserId),
          ),
        )
        .limit(1),
    );
    return row ?? null;
  }

  // ── User bans ─────────────────────────────────────────────────────────────────

  async banUser(data: NewMarketplaceUserBan): Promise<MarketplaceUserBan> {
    const [row] = await this.db.withTenantContext((tx) =>
      tx.insert(marketplaceUserBans).values(data).returning(),
    );
    return row!;
  }

  async listBansForUser(orgId: string, userId: string): Promise<MarketplaceUserBan[]> {
    return this.db.withTenantContext((tx) =>
      tx
        .select()
        .from(marketplaceUserBans)
        .where(
          and(
            eq(marketplaceUserBans.organizationId, orgId),
            eq(marketplaceUserBans.bannedUserId, userId),
          ),
        )
        .orderBy(desc(marketplaceUserBans.createdAt)),
    );
  }

  async liftBan(banId: string): Promise<void> {
    await this.db.withTenantContext((tx) =>
      tx
        .update(marketplaceUserBans)
        .set({ expiresAt: new Date() })
        .where(eq(marketplaceUserBans.id, banId)),
    );
  }

  // ── Atomic listing claim (CAS) ────────────────────────────────────────────────

  /**
   * Atomically transitions a listing from 'active' → 'reserved'.
   * Returns true if the listing was claimed; false if already taken or expired.
   * Using a single UPDATE … WHERE status='active' RETURNING eliminates the
   * read-then-write race between concurrent buyers.
   */
  async claimListingForTransaction(listingId: string, sellerUserId: string): Promise<boolean> {
    const rows = await this.db.withResidentContext(sellerUserId, (tx) =>
      tx
        .update(listings)
        .set({ status: 'reserved', updatedAt: new Date() })
        .where(
          and(
            eq(listings.id, listingId),
            eq(listings.sellerUserId, sellerUserId),
            eq(listings.status, 'active'),
            // Exclude listings that have passed their expiry even if the cron hasn't swept yet
            or(isNull(listings.expiresAt), gt(listings.expiresAt, new Date())),
          ),
        )
        .returning({ id: listings.id }),
    );
    return rows.length > 0;
  }

  // ── Stats for Inngest expire job ──────────────────────────────────────────────

  async countActiveWithExpiry(): Promise<number> {
    const [row] = await this.db.withSystemContext((tx) =>
      tx
        .select({ cnt: sql<number>`count(*)` })
        .from(listings)
        .where(and(eq(listings.status, 'active'), sql`expires_at IS NOT NULL`)),
    );
    return Number(row?.cnt ?? 0);
  }
}
