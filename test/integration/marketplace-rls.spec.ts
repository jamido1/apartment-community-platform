/**
 * RLS integration tests for the marketplace module.
 *
 * Asserts:
 *   - Listings visible to active residents of the same property, not other properties or orgs
 *   - Individual rating rows private to rater/rated/PM — not visible to strangers
 *   - Listing reports visible to PM in same org, not cross-tenant
 *   - Transactions visible only to buyer/seller/PM
 *   - User bans only visible to PM in the org
 *
 * Strategy:
 *   migratorDb (DATABASE_MIGRATOR_URL or DATABASE_URL, BYPASSRLS) — fixture setup & teardown
 *   appDb      (DATABASE_URL, subject to RLS)                      — all policy assertions
 */
import 'dotenv/config';
import 'reflect-metadata';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { eq, sql } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import * as schema from '../../src/db/schema';
import {
  organizations,
  organizationMemberships,
  users,
  properties,
  residentMemberships,
  listings,
  listingTransactions,
  ratings,
  listingReports,
  marketplaceUserBans,
} from '../../src/db/schema';

type DB = PostgresJsDatabase<typeof schema>;

const migratorUrl = process.env['DATABASE_MIGRATOR_URL'] ?? process.env['DATABASE_URL']!;
const appUrl      = process.env['DATABASE_URL']!;

if (!appUrl) {
  throw new Error('DATABASE_URL is required for marketplace RLS integration tests');
}

const migratorClient = postgres(migratorUrl, { max: 2 });
const appClient      = postgres(appUrl, { max: 2 });
const mdb: DB = drizzle(migratorClient, { schema });
const adb: DB = drizzle(appClient, { schema });

// IDs populated in beforeAll
let orgA = '', orgB = '';
let residentA = '', residentB = '', residentOtherProp = '';
let pmUserA = '';
let propA = '', propB = '';
let listingId = '', otherPropListingId = '';
let transactionId = '';
let ratingId = '';
let reportId = '';
let banId = '';

async function setCtx(db: DB, userId: string, orgId: string): Promise<void> {
  await db.execute(sql`
    SELECT set_config('app.current_user_id', ${userId}, true),
           set_config('app.current_org_id',  ${orgId},  true)
  `);
}

// ── Fixture setup ─────────────────────────────────────────────────────────────

beforeAll(async () => {
  if (!appUrl) return;

  await mdb.transaction(async (tx) => {
    // Orgs
    const [oA] = await tx.insert(organizations).values({ name: 'RLS-Org-A', slug: `rls-mkt-a-${Date.now()}`, billingEmail: 'a@test.com' }).returning();
    const [oB] = await tx.insert(organizations).values({ name: 'RLS-Org-B', slug: `rls-mkt-b-${Date.now()}`, billingEmail: 'b@test.com' }).returning();
    orgA = oA!.id; orgB = oB!.id;

    // Properties
    const [pA] = await tx.insert(properties).values({ organizationId: orgA, name: 'PropA', address: '1 A St', city: 'Boston', state: 'MA', postalCode: '02101', country: 'US', timezone: 'America/New_York' }).returning();
    const [pB] = await tx.insert(properties).values({ organizationId: orgA, name: 'PropB', address: '2 B St', city: 'Boston', state: 'MA', postalCode: '02101', country: 'US', timezone: 'America/New_York' }).returning();
    propA = pA!.id; propB = pB!.id;

    // Users
    const ts = Date.now();
    const [uA] = await tx.insert(users).values({ clerkId: `rls-res-a-${ts}`, email: `res-a-${ts}@test.com`, name: 'Res A' }).returning();
    const [uB] = await tx.insert(users).values({ clerkId: `rls-res-b-${ts}`, email: `res-b-${ts}@test.com`, name: 'Res B' }).returning();
    const [uOP] = await tx.insert(users).values({ clerkId: `rls-res-op-${ts}`, email: `res-op-${ts}@test.com`, name: 'Res OtherProp' }).returning();
    const [uPM] = await tx.insert(users).values({ clerkId: `rls-pm-a-${ts}`, email: `pm-a-${ts}@test.com`, name: 'PM A' }).returning();
    residentA = uA!.id; residentB = uB!.id;
    residentOtherProp = uOP!.id; pmUserA = uPM!.id;

    // Memberships
    await tx.insert(organizationMemberships).values({ organizationId: orgA, userId: pmUserA, orgRole: 'owner' });

    // Resident memberships — active in propA
    await tx.insert(residentMemberships).values([
      { organizationId: orgA, userId: residentA, propertyId: propA, inviteeName: 'Res A', status: 'active', activatedAt: new Date() },
      { organizationId: orgA, userId: residentB, propertyId: propA, inviteeName: 'Res B', status: 'active', activatedAt: new Date() },
      // residentOtherProp is in propB
      { organizationId: orgA, userId: residentOtherProp, propertyId: propB, inviteeName: 'Res OP', status: 'active', activatedAt: new Date() },
    ]);

    // Listing in propA by residentA
    const [lst] = await tx.insert(listings).values({
      organizationId: orgA,
      propertyId: propA,
      sellerUserId: residentA,
      type: 'for_sale',
      title: 'RLS Test Item',
      description: 'Test item for RLS validation',
      status: 'active',
    }).returning();
    listingId = lst!.id;

    // Listing in propB
    const [lst2] = await tx.insert(listings).values({
      organizationId: orgA,
      propertyId: propB,
      sellerUserId: residentOtherProp,
      type: 'for_sale',
      title: 'Other Prop Item',
      description: 'Item in property B',
      status: 'active',
    }).returning();
    otherPropListingId = lst2!.id;

    // Transaction: residentA sells to residentB
    const [txn] = await tx.insert(listingTransactions).values({
      organizationId: orgA,
      listingId,
      sellerUserId: residentA,
      buyerUserId: residentB,
      status: 'completed',
    }).returning();
    transactionId = txn!.id;

    // Rating from residentB for residentA
    const [rat] = await tx.insert(ratings).values({
      organizationId: orgA,
      transactionId,
      raterUserId: residentB,
      ratedUserId: residentA,
      stars: 5,
      comment: 'Great seller!',
    }).returning();
    ratingId = rat!.id;

    // Listing report
    const [rep] = await tx.insert(listingReports).values({
      organizationId: orgA,
      propertyId: propA,
      listingId,
      reporterUserId: residentB,
      reason: 'Suspicious item',
    }).returning();
    reportId = rep!.id;

    // Ban on residentA
    const [ban] = await tx.insert(marketplaceUserBans).values({
      organizationId: orgA,
      bannedUserId: residentA,
      bannedByUserId: pmUserA,
      reason: 'Test ban',
    }).returning();
    banId = ban!.id;
  });
});

afterAll(async () => {
  if (!orgA) return;
  // Clean up all fixture data in dependency order
  await mdb.execute(sql`DELETE FROM marketplace_user_bans WHERE organization_id = ${orgA}::uuid`);
  await mdb.execute(sql`DELETE FROM listing_reports WHERE organization_id = ${orgA}::uuid`);
  await mdb.execute(sql`DELETE FROM ratings WHERE organization_id = ${orgA}::uuid`);
  await mdb.execute(sql`DELETE FROM listing_transactions WHERE organization_id = ${orgA}::uuid`);
  await mdb.execute(sql`DELETE FROM listings WHERE organization_id = ${orgA}::uuid OR organization_id = ${orgB}::uuid`);
  await mdb.execute(sql`DELETE FROM resident_memberships WHERE organization_id = ${orgA}::uuid`);
  await mdb.execute(sql`DELETE FROM organization_memberships WHERE organization_id = ${orgA}::uuid OR organization_id = ${orgB}::uuid`);
  await mdb.execute(sql`DELETE FROM users WHERE id IN (${residentA}::uuid, ${residentB}::uuid, ${residentOtherProp}::uuid, ${pmUserA}::uuid)`);
  await mdb.execute(sql`DELETE FROM properties WHERE organization_id = ${orgA}::uuid OR organization_id = ${orgB}::uuid`);
  await mdb.execute(sql`DELETE FROM organizations WHERE id IN (${orgA}::uuid, ${orgB}::uuid)`);

  await migratorClient.end();
  await appClient.end();
});

// ── Listing visibility ────────────────────────────────────────────────────────

describe('Listing RLS', () => {
  it('resident in propA sees propA listing', async () => {
    const rows = await adb.transaction(async (tx) => {
      await setCtx(tx as unknown as DB, residentA, '');
      return tx.select().from(listings).where(eq(listings.id, listingId));
    });
    expect(rows.length).toBe(1);
  });

  it('resident in propA does NOT see propB listing', async () => {
    const rows = await adb.transaction(async (tx) => {
      await setCtx(tx as unknown as DB, residentA, '');
      return tx.select().from(listings).where(eq(listings.id, otherPropListingId));
    });
    expect(rows.length).toBe(0);
  });

  it('resident in propB sees propB listing but NOT propA listing', async () => {
    const [propARow, propBRow] = await adb.transaction(async (tx) => {
      await setCtx(tx as unknown as DB, residentOtherProp, '');
      const r1 = await tx.select().from(listings).where(eq(listings.id, listingId));
      const r2 = await tx.select().from(listings).where(eq(listings.id, otherPropListingId));
      return [r1, r2] as const;
    });
    expect(propARow.length).toBe(0);
    expect(propBRow.length).toBe(1);
  });

  it('PM (org context) sees all listings in org', async () => {
    const rows = await adb.transaction(async (tx) => {
      await setCtx(tx as unknown as DB, pmUserA, orgA);
      return tx.select().from(listings).where(eq(listings.organizationId, orgA));
    });
    expect(rows.length).toBeGreaterThanOrEqual(2);
  });

  it('cross-org PM sees no listings', async () => {
    const rows = await adb.transaction(async (tx) => {
      await setCtx(tx as unknown as DB, pmUserA, orgB);
      return tx.select().from(listings).where(eq(listings.id, listingId));
    });
    expect(rows.length).toBe(0);
  });
});

// ── Rating row privacy ────────────────────────────────────────────────────────

describe('Rating RLS — individual row privacy', () => {
  it('rater can see own rating row', async () => {
    const rows = await adb.transaction(async (tx) => {
      await setCtx(tx as unknown as DB, residentB, '');
      return tx.select().from(ratings).where(eq(ratings.id, ratingId));
    });
    expect(rows.length).toBe(1);
  });

  it('rated user can see row rating them', async () => {
    const rows = await adb.transaction(async (tx) => {
      await setCtx(tx as unknown as DB, residentA, '');
      return tx.select().from(ratings).where(eq(ratings.id, ratingId));
    });
    expect(rows.length).toBe(1);
  });

  it('unrelated resident cannot see rating row', async () => {
    const rows = await adb.transaction(async (tx) => {
      await setCtx(tx as unknown as DB, residentOtherProp, '');
      return tx.select().from(ratings).where(eq(ratings.id, ratingId));
    });
    expect(rows.length).toBe(0);
  });

  it('PM in same org can see rating row', async () => {
    const rows = await adb.transaction(async (tx) => {
      await setCtx(tx as unknown as DB, pmUserA, orgA);
      return tx.select().from(ratings).where(eq(ratings.id, ratingId));
    });
    expect(rows.length).toBe(1);
  });
});

// ── Transaction visibility ────────────────────────────────────────────────────

describe('Transaction RLS', () => {
  it('seller sees own transaction', async () => {
    const rows = await adb.transaction(async (tx) => {
      await setCtx(tx as unknown as DB, residentA, '');
      return tx.select().from(listingTransactions).where(eq(listingTransactions.id, transactionId));
    });
    expect(rows.length).toBe(1);
  });

  it('buyer sees own transaction', async () => {
    const rows = await adb.transaction(async (tx) => {
      await setCtx(tx as unknown as DB, residentB, '');
      return tx.select().from(listingTransactions).where(eq(listingTransactions.id, transactionId));
    });
    expect(rows.length).toBe(1);
  });

  it('unrelated resident cannot see transaction', async () => {
    const rows = await adb.transaction(async (tx) => {
      await setCtx(tx as unknown as DB, residentOtherProp, '');
      return tx.select().from(listingTransactions).where(eq(listingTransactions.id, transactionId));
    });
    expect(rows.length).toBe(0);
  });

  it('PM in same org sees transaction', async () => {
    const rows = await adb.transaction(async (tx) => {
      await setCtx(tx as unknown as DB, pmUserA, orgA);
      return tx.select().from(listingTransactions).where(eq(listingTransactions.id, transactionId));
    });
    expect(rows.length).toBe(1);
  });
});

// ── Listing report visibility ─────────────────────────────────────────────────

describe('Listing Report RLS', () => {
  it('reporter (resident) sees own report', async () => {
    const rows = await adb.transaction(async (tx) => {
      await setCtx(tx as unknown as DB, residentB, '');
      return tx.select().from(listingReports).where(eq(listingReports.id, reportId));
    });
    expect(rows.length).toBe(1);
  });

  it('non-reporter resident cannot see report', async () => {
    const rows = await adb.transaction(async (tx) => {
      await setCtx(tx as unknown as DB, residentA, '');
      return tx.select().from(listingReports).where(eq(listingReports.id, reportId));
    });
    expect(rows.length).toBe(0);
  });

  it('PM in same org sees report', async () => {
    const rows = await adb.transaction(async (tx) => {
      await setCtx(tx as unknown as DB, pmUserA, orgA);
      return tx.select().from(listingReports).where(eq(listingReports.id, reportId));
    });
    expect(rows.length).toBe(1);
  });

  it('PM in different org cannot see report', async () => {
    const rows = await adb.transaction(async (tx) => {
      await setCtx(tx as unknown as DB, pmUserA, orgB);
      return tx.select().from(listingReports).where(eq(listingReports.id, reportId));
    });
    expect(rows.length).toBe(0);
  });
});

// ── Marketplace user ban visibility ──────────────────────────────────────────

describe('Marketplace User Ban RLS', () => {
  it('PM in same org sees the ban', async () => {
    const rows = await adb.transaction(async (tx) => {
      await setCtx(tx as unknown as DB, pmUserA, orgA);
      return tx.select().from(marketplaceUserBans).where(eq(marketplaceUserBans.id, banId));
    });
    expect(rows.length).toBe(1);
  });

  it('PM in different org cannot see ban', async () => {
    const rows = await adb.transaction(async (tx) => {
      await setCtx(tx as unknown as DB, pmUserA, orgB);
      return tx.select().from(marketplaceUserBans).where(eq(marketplaceUserBans.id, banId));
    });
    expect(rows.length).toBe(0);
  });

  it('resident cannot see ban', async () => {
    const rows = await adb.transaction(async (tx) => {
      await setCtx(tx as unknown as DB, residentA, '');
      return tx.select().from(marketplaceUserBans).where(eq(marketplaceUserBans.id, banId));
    });
    expect(rows.length).toBe(0);
  });
});
