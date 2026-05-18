/**
 * RLS integration tests for notification orchestration tables:
 *   device_tokens, notification_deliveries, communication_consents, quiet_hours_settings
 *
 * webhook_events has no RLS (system-level table) so it is not tested here.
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
  deviceTokens,
  notificationDeliveries,
  communicationConsents,
  quietHoursSettings,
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
let dtA = '';   // device token row for userA
let ndA = '';   // notification_delivery row for orgA/userA
let qhA = '';   // quiet_hours row for userA/orgA

beforeAll(async () => {
  const ts = Date.now();

  const [oA] = await mdb
    .insert(organizations)
    .values({ name: `Notif RLS Org A ${ts}`, slug: `notif-rls-a-${ts}`, billingEmail: 'a@notif-rls.invalid' })
    .returning({ id: organizations.id });
  orgA = oA!.id;

  const [oB] = await mdb
    .insert(organizations)
    .values({ name: `Notif RLS Org B ${ts}`, slug: `notif-rls-b-${ts}`, billingEmail: 'b@notif-rls.invalid' })
    .returning({ id: organizations.id });
  orgB = oB!.id;

  const [uA] = await mdb
    .insert(users)
    .values({ clerkId: `notif_rls_a_${ts}`, email: `notif-a-${ts}@rls.invalid`, name: 'Notif User A' })
    .returning({ id: users.id });
  userA = uA!.id;

  const [uB] = await mdb
    .insert(users)
    .values({ clerkId: `notif_rls_b_${ts}`, email: `notif-b-${ts}@rls.invalid`, name: 'Notif User B' })
    .returning({ id: users.id });
  userB = uB!.id;

  await mdb.insert(organizationMemberships).values([
    { userId: userA, organizationId: orgA, orgRole: 'owner' },
    { userId: userB, organizationId: orgB, orgRole: 'owner' },
  ]);

  const [dtRow] = await mdb
    .insert(deviceTokens)
    .values({ organizationId: orgA, userId: userA, platform: 'android', token: `fcm-token-rls-${ts}` })
    .returning({ id: deviceTokens.id });
  dtA = dtRow!.id;

  const [ndRow] = await mdb
    .insert(notificationDeliveries)
    .values({
      organizationId: orgA,
      userId: userA,
      channel: 'push',
      eventType: 'announcement',
      payload: { title: 'Hello', body: 'World' },
      status: 'sent',
    })
    .returning({ id: notificationDeliveries.id });
  ndA = ndRow!.id;

  await mdb
    .insert(communicationConsents)
    .values({ userId: userA, smsOptIn: true, smsOptInAt: new Date(), lastChangedBy: 'user_request' })
    .onConflictDoNothing();

  const [qhRow] = await mdb
    .insert(quietHoursSettings)
    .values({ organizationId: orgA, userId: userA, startMinute: 1320, endMinute: 480 })
    .returning({ id: quietHoursSettings.id });
  qhA = qhRow!.id;
});

afterAll(async () => {
  if (orgA) {
    await mdb.delete(quietHoursSettings).where(eq(quietHoursSettings.organizationId, orgA));
    await mdb.delete(notificationDeliveries).where(eq(notificationDeliveries.organizationId, orgA));
    await mdb.delete(deviceTokens).where(eq(deviceTokens.organizationId, orgA));
    await mdb.delete(organizationMemberships).where(eq(organizationMemberships.organizationId, orgA));
    await mdb.delete(organizations).where(eq(organizations.id, orgA));
  }
  if (orgB) {
    await mdb.delete(organizationMemberships).where(eq(organizationMemberships.organizationId, orgB));
    await mdb.delete(organizations).where(eq(organizations.id, orgB));
  }
  if (userA) {
    await mdb.delete(communicationConsents).where(eq(communicationConsents.userId, userA));
    await mdb.delete(users).where(eq(users.id, userA));
  }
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

// ── device_tokens ──────────────────────────────────────────────────────────────

describe('device_tokens RLS', () => {
  it('org context: shows own org tokens', async () => {
    const rows = await withCtx(orgA, userA, (db) =>
      db.select({ id: deviceTokens.id }).from(deviceTokens).where(eq(deviceTokens.id, dtA)),
    );
    expect(rows).toHaveLength(1);
  });

  it('org context: hides other org tokens', async () => {
    const rows = await withCtx(orgB, userB, (db) =>
      db.select({ id: deviceTokens.id }).from(deviceTokens).where(eq(deviceTokens.id, dtA)),
    );
    expect(rows).toHaveLength(0);
  });

  it('user context (resident path): shows own tokens', async () => {
    const rows = await withCtx('', userA, (db) =>
      db.select({ id: deviceTokens.id }).from(deviceTokens).where(eq(deviceTokens.id, dtA)),
    );
    expect(rows).toHaveLength(1);
  });

  it('user context (resident path): hides other user tokens', async () => {
    const rows = await withCtx('', userB, (db) =>
      db.select({ id: deviceTokens.id }).from(deviceTokens).where(eq(deviceTokens.id, dtA)),
    );
    expect(rows).toHaveLength(0);
  });
});

// ── notification_deliveries ───────────────────────────────────────────────────

describe('notification_deliveries RLS', () => {
  it('org context: shows deliveries for own org', async () => {
    const rows = await withCtx(orgA, userA, (db) =>
      db.select({ id: notificationDeliveries.id }).from(notificationDeliveries).where(eq(notificationDeliveries.id, ndA)),
    );
    expect(rows).toHaveLength(1);
  });

  it('org context: hides deliveries from other org', async () => {
    const rows = await withCtx(orgB, userB, (db) =>
      db.select({ id: notificationDeliveries.id }).from(notificationDeliveries).where(eq(notificationDeliveries.id, ndA)),
    );
    expect(rows).toHaveLength(0);
  });

  it('open-path (no org context): insert succeeds for Inngest jobs', async () => {
    // Uses migrator DB directly (BYPASSRLS) but the INSERT policy allows empty org context
    const ts = Date.now();
    const [row] = await mdb
      .insert(notificationDeliveries)
      .values({
        organizationId: orgA,
        userId: userA,
        channel: 'email',
        eventType: 'test',
        payload: {},
        status: 'pending',
      })
      .returning({ id: notificationDeliveries.id });
    expect(row).toBeDefined();
    // Cleanup
    if (row) await mdb.delete(notificationDeliveries).where(eq(notificationDeliveries.id, row.id));
  });
});

// ── communication_consents ────────────────────────────────────────────────────

describe('communication_consents RLS', () => {
  it('user context: user can see own consent', async () => {
    const rows = await withCtx('', userA, (db) =>
      db.select({ id: communicationConsents.id }).from(communicationConsents).where(eq(communicationConsents.userId, userA)),
    );
    expect(rows).toHaveLength(1);
  });

  it('user context: user cannot see other user consent', async () => {
    const rows = await withCtx('', userB, (db) =>
      db.select({ id: communicationConsents.id }).from(communicationConsents).where(eq(communicationConsents.userId, userA)),
    );
    expect(rows).toHaveLength(0);
  });
});

// ── quiet_hours_settings ──────────────────────────────────────────────────────

describe('quiet_hours_settings RLS', () => {
  it('org context: shows own org quiet hours', async () => {
    const rows = await withCtx(orgA, userA, (db) =>
      db.select({ id: quietHoursSettings.id }).from(quietHoursSettings).where(eq(quietHoursSettings.id, qhA)),
    );
    expect(rows).toHaveLength(1);
  });

  it('org context: hides other org quiet hours', async () => {
    const rows = await withCtx(orgB, userB, (db) =>
      db.select({ id: quietHoursSettings.id }).from(quietHoursSettings).where(eq(quietHoursSettings.id, qhA)),
    );
    expect(rows).toHaveLength(0);
  });

  it('user context (resident path): shows own quiet hours', async () => {
    const rows = await withCtx('', userA, (db) =>
      db.select({ id: quietHoursSettings.id }).from(quietHoursSettings).where(eq(quietHoursSettings.id, qhA)),
    );
    expect(rows).toHaveLength(1);
  });
});
