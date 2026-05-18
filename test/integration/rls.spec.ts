/**
 * RLS integration tests — executes against the real Neon database.
 *
 * Strategy:
 *   - migratorDb  (DATABASE_MIGRATOR_URL, BYPASSRLS)  → inserts and cleans up test fixtures
 *   - appDb       (DATABASE_URL, subject to RLS)       → all policy assertions
 *
 * Each assertion runs inside a transaction so set_config(..., true) settings are
 * transaction-local and never leak between tests.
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
  users,
  organizationMemberships,
  properties,
  invitations,
  residentInvitations,
  residentMemberships,
  userProfiles,
  notificationPreferences,
} from '../../src/db/schema';

type DB = PostgresJsDatabase<typeof schema>;

const migratorUrl = process.env.DATABASE_MIGRATOR_URL ?? process.env.DATABASE_URL!;
const appUrl = process.env.DATABASE_URL!;

const migratorClient = postgres(migratorUrl, { max: 2 });
const appClient = postgres(appUrl, { max: 2 });
const mdb: DB = drizzle(migratorClient, { schema });
const adb: DB = drizzle(appClient, { schema });

// IDs created in beforeAll; used by every test and cleaned up in afterAll
let orgA = '';
let orgB = '';
let userA = '';
let userB = '';
let propA = '';
let invA = '';
let riA = '';
let rmA = '';

beforeAll(async () => {
  const ts = Date.now();

  const [oA] = await mdb
    .insert(organizations)
    .values({ name: 'RLS Test Org A', slug: `rls-a-${ts}`, billingEmail: 'a@rls.invalid' })
    .returning({ id: organizations.id });
  orgA = oA!.id;

  const [oB] = await mdb
    .insert(organizations)
    .values({ name: 'RLS Test Org B', slug: `rls-b-${ts}`, billingEmail: 'b@rls.invalid' })
    .returning({ id: organizations.id });
  orgB = oB!.id;

  const [uA] = await mdb
    .insert(users)
    .values({ clerkId: `clerk_rls_a_${ts}`, email: `rls-a-${ts}@rls.invalid`, name: 'RLS User A' })
    .returning({ id: users.id });
  userA = uA!.id;

  const [uB] = await mdb
    .insert(users)
    .values({ clerkId: `clerk_rls_b_${ts}`, email: `rls-b-${ts}@rls.invalid`, name: 'RLS User B' })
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
      name: 'RLS Property A',
      address: '1 Test St',
      city: 'Testville',
      state: 'TX',
      postalCode: '12345',
    })
    .returning({ id: properties.id });
  propA = pA!.id;

  const [iARow] = await mdb
    .insert(invitations)
    .values({
      organizationId: orgA,
      inviteeEmail: `rls-inv-${ts}@rls.invalid`,
      orgRole: 'staff',
      token: `rls-inv-token-${ts}`,
      expiresAt: new Date(Date.now() + 86_400_000),
    })
    .returning({ id: invitations.id });
  invA = iARow!.id;

  const [riARow] = await mdb
    .insert(residentInvitations)
    .values({
      organizationId: orgA,
      propertyId: propA,
      inviteeName: 'RLS Resident A',
      token: `rls-ri-token-${ts}`,
      expiresAt: new Date(Date.now() + 86_400_000),
    })
    .returning({ id: residentInvitations.id });
  riA = riARow!.id;

  const [rmARow] = await mdb
    .insert(residentMemberships)
    .values({
      organizationId: orgA,
      userId: userA,
      propertyId: propA,
      inviteeName: 'RLS Resident A',
      status: 'active',
    })
    .returning({ id: residentMemberships.id });
  rmA = rmARow!.id;

  await mdb.insert(userProfiles).values({ userId: userA }).onConflictDoNothing();

  await mdb
    .insert(notificationPreferences)
    .values({ organizationId: orgA, userId: userA, propertyId: propA })
    .onConflictDoNothing();
});

afterAll(async () => {
  if (orgA) {
    await mdb.delete(notificationPreferences).where(eq(notificationPreferences.organizationId, orgA));
    await mdb.delete(userProfiles).where(eq(userProfiles.userId, userA));
    await mdb.delete(residentMemberships).where(eq(residentMemberships.organizationId, orgA));
    await mdb.delete(residentInvitations).where(eq(residentInvitations.organizationId, orgA));
    await mdb.delete(invitations).where(eq(invitations.organizationId, orgA));
    await mdb.delete(properties).where(eq(properties.organizationId, orgA));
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

/**
 * Run a query inside a transaction with the given RLS context vars.
 * Pass null to leave the setting unset (policy sees NULL → evaluates false).
 * Pass '' to set empty string (triggers open-path on invitations / resident_invitations).
 */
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

// ─── organizations ────────────────────────────────────────────────────────────

describe('organizations — org_select policy', () => {
  it('returns the row when org context matches', async () => {
    const rows = await withCtx(orgA, userA, (db) =>
      db.select().from(organizations).where(eq(organizations.id, orgA)),
    );
    expect(rows).toHaveLength(1);
  });

  it('hides the row when org context belongs to a different org', async () => {
    const rows = await withCtx(orgB, userB, (db) =>
      db.select().from(organizations).where(eq(organizations.id, orgA)),
    );
    expect(rows).toHaveLength(0);
  });

  it('hides the row with no context at all', async () => {
    const rows = await withCtx(null, null, (db) =>
      db.select().from(organizations).where(eq(organizations.id, orgA)),
    );
    expect(rows).toHaveLength(0);
  });
});

// ─── users ────────────────────────────────────────────────────────────────────

describe('users — users_select USING (true) policy', () => {
  it('returns rows without any context (needed by AuthMiddleware)', async () => {
    const rows = await withCtx(null, null, (db) =>
      db.select().from(users).where(eq(users.id, userA)),
    );
    expect(rows).toHaveLength(1);
  });
});

// ─── properties ───────────────────────────────────────────────────────────────

describe('properties — properties_select policy', () => {
  it('returns the row for correct org', async () => {
    const rows = await withCtx(orgA, userA, (db) =>
      db.select().from(properties).where(eq(properties.id, propA)),
    );
    expect(rows).toHaveLength(1);
  });

  it('hides the row for a different org', async () => {
    const rows = await withCtx(orgB, userB, (db) =>
      db.select().from(properties).where(eq(properties.id, propA)),
    );
    expect(rows).toHaveLength(0);
  });
});

// ─── invitations ──────────────────────────────────────────────────────────────

describe('invitations — invitations_select policy (org + open-path)', () => {
  it('returns the row with correct org context', async () => {
    const rows = await withCtx(orgA, userA, (db) =>
      db.select().from(invitations).where(eq(invitations.id, invA)),
    );
    expect(rows).toHaveLength(1);
  });

  it('hides the row with a different org context', async () => {
    const rows = await withCtx(orgB, userB, (db) =>
      db.select().from(invitations).where(eq(invitations.id, invA)),
    );
    expect(rows).toHaveLength(0);
  });

  it('returns the row via open-path (empty-string org — token acceptance flow)', async () => {
    const rows = await withCtx('', null, (db) =>
      db.select().from(invitations).where(eq(invitations.id, invA)),
    );
    expect(rows).toHaveLength(1);
  });

});

// ─── resident_invitations ─────────────────────────────────────────────────────

describe('resident_invitations — ri_select policy (org + open-path)', () => {
  it('returns the row with correct org context', async () => {
    const rows = await withCtx(orgA, userA, (db) =>
      db.select().from(residentInvitations).where(eq(residentInvitations.id, riA)),
    );
    expect(rows).toHaveLength(1);
  });

  it('hides the row with a different org context', async () => {
    const rows = await withCtx(orgB, userB, (db) =>
      db.select().from(residentInvitations).where(eq(residentInvitations.id, riA)),
    );
    expect(rows).toHaveLength(0);
  });

  it('returns the row via open-path (empty-string org — token acceptance flow)', async () => {
    const rows = await withCtx('', null, (db) =>
      db.select().from(residentInvitations).where(eq(residentInvitations.id, riA)),
    );
    expect(rows).toHaveLength(1);
  });

});

// ─── resident_memberships ─────────────────────────────────────────────────────

describe('resident_memberships — rm_select dual-path policy', () => {
  it('returns the row via org context (PM path)', async () => {
    const rows = await withCtx(orgA, userA, (db) =>
      db.select().from(residentMemberships).where(eq(residentMemberships.id, rmA)),
    );
    expect(rows).toHaveLength(1);
  });

  it('returns the row via user context (resident path — withResidentContext pattern)', async () => {
    // withResidentContext sets org='' and user=userId
    const rows = await withCtx('', userA, (db) =>
      db.select().from(residentMemberships).where(eq(residentMemberships.id, rmA)),
    );
    expect(rows).toHaveLength(1);
  });

  it('hides the row when user context is a different user', async () => {
    const rows = await withCtx('', userB, (db) =>
      db.select().from(residentMemberships).where(eq(residentMemberships.id, rmA)),
    );
    expect(rows).toHaveLength(0);
  });

  it('hides the row when org context is a different org', async () => {
    const rows = await withCtx(orgB, userB, (db) =>
      db.select().from(residentMemberships).where(eq(residentMemberships.id, rmA)),
    );
    expect(rows).toHaveLength(0);
  });

  it('hides the row with no context', async () => {
    const rows = await withCtx(null, null, (db) =>
      db.select().from(residentMemberships).where(eq(residentMemberships.id, rmA)),
    );
    expect(rows).toHaveLength(0);
  });
});

// ─── user_profiles ────────────────────────────────────────────────────────────

describe('user_profiles — up_select policy', () => {
  it('returns the profile when user context matches', async () => {
    const rows = await withCtx(null, userA, (db) =>
      db.select().from(userProfiles).where(eq(userProfiles.userId, userA)),
    );
    expect(rows).toHaveLength(1);
  });

  it('hides the profile when user context is a different user', async () => {
    const rows = await withCtx(null, userB, (db) =>
      db.select().from(userProfiles).where(eq(userProfiles.userId, userA)),
    );
    expect(rows).toHaveLength(0);
  });

  it('hides the profile with no context', async () => {
    const rows = await withCtx(null, null, (db) =>
      db.select().from(userProfiles).where(eq(userProfiles.userId, userA)),
    );
    expect(rows).toHaveLength(0);
  });
});

// ─── notification_preferences ─────────────────────────────────────────────────

describe('notification_preferences — np_select policy', () => {
  it('returns prefs when user context matches', async () => {
    const rows = await withCtx(null, userA, (db) =>
      db.select().from(notificationPreferences).where(eq(notificationPreferences.userId, userA)),
    );
    expect(rows).toHaveLength(1);
  });

  it('hides prefs when user context is a different user', async () => {
    const rows = await withCtx(null, userB, (db) =>
      db.select().from(notificationPreferences).where(eq(notificationPreferences.userId, userA)),
    );
    expect(rows).toHaveLength(0);
  });
});
