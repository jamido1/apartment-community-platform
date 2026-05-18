/**
 * RLS integration tests for announcement tables:
 *   announcement_broadcasts, announcements, announcement_unit_targets
 *
 * Strategy:
 *   - migratorDb  (DATABASE_MIGRATOR_URL, BYPASSRLS)  → inserts and cleans up fixtures
 *   - appDb       (DATABASE_URL, subject to RLS)       → all policy assertions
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
  announcementBroadcasts,
  announcements,
} from '../../src/db/schema';

type DB = PostgresJsDatabase<typeof schema>;

const migratorUrl = process.env.DATABASE_MIGRATOR_URL ?? process.env.DATABASE_URL!;
const appUrl = process.env.DATABASE_URL!;

const migratorClient = postgres(migratorUrl, { max: 2 });
const appClient = postgres(appUrl, { max: 2 });
const mdb: DB = drizzle(migratorClient, { schema });
const adb: DB = drizzle(appClient, { schema });

let orgA = '';
let orgB = '';
let userA = '';
let userB = '';
let propA = '';
let broadcastA = '';
let announcementA = '';

beforeAll(async () => {
  const ts = Date.now();

  const [oA] = await mdb
    .insert(organizations)
    .values({ name: `Ann RLS Org A ${ts}`, slug: `ann-rls-a-${ts}`, billingEmail: 'a@ann-rls.invalid' })
    .returning({ id: organizations.id });
  orgA = oA!.id;

  const [oB] = await mdb
    .insert(organizations)
    .values({ name: `Ann RLS Org B ${ts}`, slug: `ann-rls-b-${ts}`, billingEmail: 'b@ann-rls.invalid' })
    .returning({ id: organizations.id });
  orgB = oB!.id;

  const [uA] = await mdb
    .insert(users)
    .values({ clerkId: `ann_rls_a_${ts}`, email: `ann-a-${ts}@rls.invalid`, name: 'Ann RLS User A' })
    .returning({ id: users.id });
  userA = uA!.id;

  const [uB] = await mdb
    .insert(users)
    .values({ clerkId: `ann_rls_b_${ts}`, email: `ann-b-${ts}@rls.invalid`, name: 'Ann RLS User B' })
    .returning({ id: users.id });
  userB = uB!.id;

  await mdb.insert(organizationMemberships).values([
    { userId: userA, organizationId: orgA, orgRole: 'owner' },
    { userId: userB, organizationId: orgB, orgRole: 'owner' },
  ]);

  const [pA] = await mdb
    .insert(properties)
    .values({
      organizationId: orgA,
      name: 'Ann RLS Property A',
      address: '1 Ann St',
      city: 'Testville',
      state: 'TX',
      postalCode: '12345',
    })
    .returning({ id: properties.id });
  propA = pA!.id;

  const [bA] = await mdb
    .insert(announcementBroadcasts)
    .values({
      organizationId: orgA,
      senderUserId: userA,
      title: 'RLS Test Broadcast',
      body: 'Test body',
      channels: ['push'],
      status: 'draft',
    })
    .returning({ id: announcementBroadcasts.id });
  broadcastA = bA!.id;

  const [aA] = await mdb
    .insert(announcements)
    .values({
      broadcastId: broadcastA,
      organizationId: orgA,
      propertyId: propA,
      status: 'draft',
    })
    .returning({ id: announcements.id });
  announcementA = aA!.id;
});

afterAll(async () => {
  if (announcementA) {
    await mdb.delete(announcements).where(eq(announcements.id, announcementA));
  }
  if (broadcastA) {
    await mdb.delete(announcementBroadcasts).where(eq(announcementBroadcasts.id, broadcastA));
  }
  if (propA) {
    await mdb.delete(properties).where(eq(properties.id, propA));
  }
  if (orgA) {
    await mdb.delete(organizationMemberships).where(eq(organizationMemberships.organizationId, orgA));
    await mdb.delete(organizations).where(eq(organizations.id, orgA));
  }
  if (orgB) {
    await mdb.delete(organizationMemberships).where(eq(organizationMemberships.organizationId, orgB));
    await mdb.delete(organizations).where(eq(organizations.id, orgB));
  }
  if (userA) await mdb.delete(users).where(eq(users.id, userA));
  if (userB) await mdb.delete(users).where(eq(users.id, userB));

  await migratorClient.end();
  await appClient.end();
});

async function withCtx<T>(
  orgId: string | null,
  userId: string | null,
  query: (db: DB) => Promise<T>,
): Promise<T> {
  return adb.transaction(async (tx) => {
    if (orgId !== null) {
      await tx.execute(sql`SELECT set_config('app.current_org_id', ${orgId}, true)`);
    }
    if (userId !== null) {
      await tx.execute(sql`SELECT set_config('app.current_user_id', ${userId}, true)`);
    }
    return query(tx as unknown as DB);
  });
}

// ── announcement_broadcasts ───────────────────────────────────────────────────

describe('announcement_broadcasts — ann_broadcast_select policy', () => {
  it('returns the broadcast with correct org context', async () => {
    const rows = await withCtx(orgA, userA, (db) =>
      db.select({ id: announcementBroadcasts.id })
        .from(announcementBroadcasts)
        .where(eq(announcementBroadcasts.id, broadcastA)),
    );
    expect(rows).toHaveLength(1);
  });

  it('hides the broadcast when org context belongs to a different org', async () => {
    const rows = await withCtx(orgB, userB, (db) =>
      db.select({ id: announcementBroadcasts.id })
        .from(announcementBroadcasts)
        .where(eq(announcementBroadcasts.id, broadcastA)),
    );
    expect(rows).toHaveLength(0);
  });

  it('hides the broadcast with no org context', async () => {
    const rows = await withCtx(null, null, (db) =>
      db.select({ id: announcementBroadcasts.id })
        .from(announcementBroadcasts)
        .where(eq(announcementBroadcasts.id, broadcastA)),
    );
    expect(rows).toHaveLength(0);
  });
});

// ── announcements ─────────────────────────────────────────────────────────────

describe('announcements — announcements_select policy', () => {
  it('returns the announcement with correct org context', async () => {
    const rows = await withCtx(orgA, userA, (db) =>
      db.select({ id: announcements.id })
        .from(announcements)
        .where(eq(announcements.id, announcementA)),
    );
    expect(rows).toHaveLength(1);
  });

  it('hides the announcement when org context belongs to a different org', async () => {
    const rows = await withCtx(orgB, userB, (db) =>
      db.select({ id: announcements.id })
        .from(announcements)
        .where(eq(announcements.id, announcementA)),
    );
    expect(rows).toHaveLength(0);
  });

  it('hides the announcement with no org context', async () => {
    const rows = await withCtx(null, null, (db) =>
      db.select({ id: announcements.id })
        .from(announcements)
        .where(eq(announcements.id, announcementA)),
    );
    expect(rows).toHaveLength(0);
  });
});

// ── Inngest open-path (UPDATE with empty org_id) ──────────────────────────────

describe('announcement_broadcasts — Inngest open-path (ann_broadcast_update policy)', () => {
  it('allows UPDATE when org_id is empty string (Inngest job path)', async () => {
    // The update policy allows: org match OR org_id = ''
    // withOrgContext in the send job sets org_id = organizationId,
    // but markBroadcastSent uses db.db directly (no RLS context = both settings absent).
    // Setting org_id = '' simulates the open-path for Inngest status transitions.
    const updated = await adb.transaction(async (tx) => {
      await tx.execute(sql`SELECT set_config('app.current_org_id', '', true)`);
      const rows = await tx
        .update(announcementBroadcasts)
        .set({ updatedAt: new Date() })
        .where(eq(announcementBroadcasts.id, broadcastA))
        .returning({ id: announcementBroadcasts.id });
      return rows;
    });
    expect(updated).toHaveLength(1);
  });
});

describe('announcements — Inngest open-path (announcements_update policy)', () => {
  it('allows UPDATE when org_id is empty string (Inngest job path)', async () => {
    const updated = await adb.transaction(async (tx) => {
      await tx.execute(sql`SELECT set_config('app.current_org_id', '', true)`);
      const rows = await tx
        .update(announcements)
        .set({ updatedAt: new Date() })
        .where(eq(announcements.id, announcementA))
        .returning({ id: announcements.id });
      return rows;
    });
    expect(updated).toHaveLength(1);
  });
});
