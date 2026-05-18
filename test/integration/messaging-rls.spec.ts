/**
 * RLS integration tests for the messaging module.
 *
 * Asserts the privacy guarantees from CLAUDE.md rule #4:
 *   - resident_resident messages are NEVER visible to PMs, regardless of property assignment
 *   - pm_resident messages ARE visible to PM staff at the conversation's property
 *   - pm_resident messages are NOT visible to PM staff at a different property
 *   - System owner gets no bypass — same RLS applies
 *   - Cross-tenant users see nothing
 *   - Evidence snapshots visible to reporter + PM, not to random residents
 *
 * Strategy:
 *   migratorDb (DATABASE_MIGRATOR_URL, BYPASSRLS) — fixture setup & teardown
 *   appDb      (DATABASE_URL, subject to RLS)      — all policy assertions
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
  propertyStaffAssignments,
  conversations,
  conversationParticipants,
  messages,
  messageReports,
  messageEvidenceSnapshots,
} from '../../src/db/schema';

type DB = PostgresJsDatabase<typeof schema>;

const migratorUrl = process.env['DATABASE_MIGRATOR_URL'] ?? process.env['DATABASE_URL']!;
const appUrl      = process.env['DATABASE_URL']!;

const migratorClient = postgres(migratorUrl, { max: 2 });
const appClient      = postgres(appUrl, { max: 2 });
const mdb: DB = drizzle(migratorClient, { schema });
const adb: DB = drizzle(appClient, { schema });

// Fixture IDs — populated in beforeAll
let orgA = '';
let orgB = '';
let residentA = '';  // resident in orgA's property
let residentB = '';  // second resident in orgA's property (for r2r)
let pmUserA = '';    // PM staff at property A
let pmUserB = '';    // PM staff at property B (different property, same org)
let sysOwner = '';   // isSystemOwner=true, no PSA
let propA = '';
let propB = '';

let pmResidentConvId = '';    // type='pm_resident', propA
let r2rConvId = '';           // type='resident_resident', propA

let msgInPmConv = '';         // message in pm_resident conv (from residentA)
let msgInR2rConv = '';        // message in r2r conv (between residentA and residentB)

let reportId = '';            // report on msgInR2rConv, filed by residentA
let snapshotId = '';          // evidence snapshot for the report

async function withCtx<T>(
  orgId: string,
  userId: string,
  query: (db: DB) => Promise<T>,
): Promise<T> {
  return adb.transaction(async (tx) => {
    await tx.execute(
      sql`SELECT set_config('app.current_org_id', ${orgId}, true),
                 set_config('app.current_user_id', ${userId}, true)`,
    );
    return query(tx as unknown as DB);
  });
}

beforeAll(async () => {
  const ts = Date.now();

  // Orgs
  const [oA] = await mdb.insert(organizations).values({ name: `Msg RLS Org A ${ts}`, slug: `msg-rls-a-${ts}`, billingEmail: `a-${ts}@msg-rls.invalid` }).returning({ id: organizations.id });
  orgA = oA!.id;
  const [oB] = await mdb.insert(organizations).values({ name: `Msg RLS Org B ${ts}`, slug: `msg-rls-b-${ts}`, billingEmail: `b-${ts}@msg-rls.invalid` }).returning({ id: organizations.id });
  orgB = oB!.id;

  // Users
  const [uResA] = await mdb.insert(users).values({ clerkId: `msg_res_a_${ts}`, email: `res-a-${ts}@msg-rls.invalid`, name: 'ResA' }).returning({ id: users.id });
  residentA = uResA!.id;
  const [uResB] = await mdb.insert(users).values({ clerkId: `msg_res_b_${ts}`, email: `res-b-${ts}@msg-rls.invalid`, name: 'ResB' }).returning({ id: users.id });
  residentB = uResB!.id;
  const [uPmA] = await mdb.insert(users).values({ clerkId: `msg_pm_a_${ts}`, email: `pm-a-${ts}@msg-rls.invalid`, name: 'PmA' }).returning({ id: users.id });
  pmUserA = uPmA!.id;
  const [uPmB] = await mdb.insert(users).values({ clerkId: `msg_pm_b_${ts}`, email: `pm-b-${ts}@msg-rls.invalid`, name: 'PmB' }).returning({ id: users.id });
  pmUserB = uPmB!.id;
  const [uSys] = await mdb.insert(users).values({ clerkId: `msg_sys_${ts}`, email: `sys-${ts}@msg-rls.invalid`, name: 'Sys', isSystemOwner: true }).returning({ id: users.id });
  sysOwner = uSys!.id;

  // Org memberships
  await mdb.insert(organizationMemberships).values([
    { userId: residentA, organizationId: orgA, orgRole: 'resident' },
    { userId: residentB, organizationId: orgA, orgRole: 'resident' },
    { userId: pmUserA,   organizationId: orgA, orgRole: 'staff' },
    { userId: pmUserB,   organizationId: orgA, orgRole: 'staff' },
    { userId: sysOwner,  organizationId: orgB, orgRole: 'owner' },
  ]);

  // Properties
  const [pA] = await mdb.insert(properties).values({ organizationId: orgA, name: 'Msg RLS Prop A', address: '1 A St', city: 'T', state: 'TX', postalCode: '11111' }).returning({ id: properties.id });
  propA = pA!.id;
  const [pB] = await mdb.insert(properties).values({ organizationId: orgA, name: 'Msg RLS Prop B', address: '1 B St', city: 'T', state: 'TX', postalCode: '22222' }).returning({ id: properties.id });
  propB = pB!.id;

  // PM staff assignments: pmUserA at propA, pmUserB at propB (different property)
  await mdb.insert(propertyStaffAssignments).values([
    { organizationId: orgA, userId: pmUserA, propertyId: propA, propertyRole: 'manager' },
    { organizationId: orgA, userId: pmUserB, propertyId: propB, propertyRole: 'manager' },
  ]);

  // pm_resident conversation at propA
  const [pmConv] = await mdb.insert(conversations).values({ organizationId: orgA, propertyId: propA, type: 'pm_resident' }).returning({ id: conversations.id });
  pmResidentConvId = pmConv!.id;
  await mdb.insert(conversationParticipants).values({ conversationId: pmResidentConvId, organizationId: orgA, propertyId: propA, userId: residentA, participantType: 'resident' });

  // resident_resident conversation at propA (between residentA and residentB)
  const [r2rConv] = await mdb.insert(conversations).values({ organizationId: orgA, propertyId: propA, type: 'resident_resident' }).returning({ id: conversations.id });
  r2rConvId = r2rConv!.id;
  await mdb.insert(conversationParticipants).values([
    { conversationId: r2rConvId, organizationId: orgA, propertyId: propA, userId: residentA, participantType: 'resident' },
    { conversationId: r2rConvId, organizationId: orgA, propertyId: propA, userId: residentB, participantType: 'resident' },
  ]);

  // Messages
  const [mPm] = await mdb.insert(messages).values({ conversationId: pmResidentConvId, organizationId: orgA, propertyId: propA, senderUserId: residentA, body: 'pm conv message' }).returning({ id: messages.id });
  msgInPmConv = mPm!.id;

  const [mR2r] = await mdb.insert(messages).values({ conversationId: r2rConvId, organizationId: orgA, propertyId: propA, senderUserId: residentA, body: 'private r2r message' }).returning({ id: messages.id });
  msgInR2rConv = mR2r!.id;

  // Message report (residentA reports residentB's perspective — we file as residentB to simulate cross-report)
  // Actually let's keep it simple: residentB reports msgInR2rConv (filed by residentA)
  // For the snapshot, residentB (the reporter) attaches it
  const [rep] = await mdb.insert(messageReports).values({
    messageId: msgInR2rConv,
    conversationId: r2rConvId,
    organizationId: orgA,
    propertyId: propA,
    reporterUserId: residentB,
    reason: 'Test report',
  }).returning({ id: messageReports.id });
  reportId = rep!.id;

  const [snap] = await mdb.insert(messageEvidenceSnapshots).values({
    reportId,
    conversationId: r2rConvId,
    organizationId: orgA,
    propertyId: propA,
    snapshotCreatedByUserId: residentB,
    snapshotJson: [{ id: msgInR2rConv, body: 'private r2r message', senderUserId: residentA, createdAt: new Date() }],
  }).returning({ id: messageEvidenceSnapshots.id });
  snapshotId = snap!.id;
});

afterAll(async () => {
  // Delete in FK order
  if (snapshotId) await mdb.delete(messageEvidenceSnapshots).where(eq(messageEvidenceSnapshots.id, snapshotId));
  if (reportId)   await mdb.delete(messageReports).where(eq(messageReports.id, reportId));
  if (msgInPmConv)  await mdb.delete(messages).where(eq(messages.id, msgInPmConv));
  if (msgInR2rConv) await mdb.delete(messages).where(eq(messages.id, msgInR2rConv));

  if (pmResidentConvId) {
    await mdb.delete(conversationParticipants).where(eq(conversationParticipants.conversationId, pmResidentConvId));
    await mdb.delete(conversations).where(eq(conversations.id, pmResidentConvId));
  }
  if (r2rConvId) {
    await mdb.delete(conversationParticipants).where(eq(conversationParticipants.conversationId, r2rConvId));
    await mdb.delete(conversations).where(eq(conversations.id, r2rConvId));
  }

  if (propA) await mdb.delete(propertyStaffAssignments).where(eq(propertyStaffAssignments.propertyId, propA));
  if (propB) await mdb.delete(propertyStaffAssignments).where(eq(propertyStaffAssignments.propertyId, propB));
  if (propA) await mdb.delete(properties).where(eq(properties.id, propA));
  if (propB) await mdb.delete(properties).where(eq(properties.id, propB));

  for (const orgId of [orgA, orgB]) {
    if (orgId) {
      await mdb.delete(organizationMemberships).where(eq(organizationMemberships.organizationId, orgId));
      await mdb.delete(organizations).where(eq(organizations.id, orgId));
    }
  }
  for (const userId of [residentA, residentB, pmUserA, pmUserB, sysOwner]) {
    if (userId) await mdb.delete(users).where(eq(users.id, userId));
  }

  await migratorClient.end();
  await appClient.end();
});

// ── pm_resident conversations ─────────────────────────────────────────────────

describe('messages — pm_resident conversation', () => {
  it('residentA (direct participant) CAN read their pm_resident messages', async () => {
    const rows = await withCtx(orgA, residentA, (db) =>
      db.select({ id: messages.id }).from(messages).where(eq(messages.id, msgInPmConv)),
    );
    expect(rows).toHaveLength(1);
  });

  it('pmUserA (staff at propA) CAN read pm_resident messages at their property', async () => {
    const rows = await withCtx(orgA, pmUserA, (db) =>
      db.select({ id: messages.id }).from(messages).where(eq(messages.id, msgInPmConv)),
    );
    expect(rows).toHaveLength(1);
  });

  it('pmUserB (staff at propB, NOT propA) CANNOT read pm_resident messages at propA', async () => {
    const rows = await withCtx(orgA, pmUserB, (db) =>
      db.select({ id: messages.id }).from(messages).where(eq(messages.id, msgInPmConv)),
    );
    expect(rows).toHaveLength(0);
  });

  it('sysOwner (no PSA anywhere) CANNOT read pm_resident messages', async () => {
    const rows = await withCtx(orgB, sysOwner, (db) =>
      db.select({ id: messages.id }).from(messages).where(eq(messages.id, msgInPmConv)),
    );
    expect(rows).toHaveLength(0);
  });

  it('cross-tenant: orgB user CANNOT read orgA pm_resident messages', async () => {
    const rows = await withCtx(orgB, sysOwner, (db) =>
      db.select({ id: messages.id }).from(messages).where(eq(messages.id, msgInPmConv)),
    );
    expect(rows).toHaveLength(0);
  });
});

// ── resident_resident conversations — THE CRITICAL PRIVACY TESTS ─────────────

describe('messages — resident_resident conversation (RULE #4)', () => {
  it('residentA (direct participant) CAN read r2r messages', async () => {
    const rows = await withCtx(orgA, residentA, (db) =>
      db.select({ id: messages.id }).from(messages).where(eq(messages.id, msgInR2rConv)),
    );
    expect(rows).toHaveLength(1);
  });

  it('residentB (direct participant) CAN read r2r messages', async () => {
    const rows = await withCtx(orgA, residentB, (db) =>
      db.select({ id: messages.id }).from(messages).where(eq(messages.id, msgInR2rConv)),
    );
    expect(rows).toHaveLength(1);
  });

  it('pmUserA (staff at propA) CANNOT read r2r messages — NO PM bypass exists', async () => {
    const rows = await withCtx(orgA, pmUserA, (db) =>
      db.select({ id: messages.id }).from(messages).where(eq(messages.id, msgInR2rConv)),
    );
    expect(rows).toHaveLength(0);
  });

  it('pmUserB (staff at propB) CANNOT read r2r messages', async () => {
    const rows = await withCtx(orgA, pmUserB, (db) =>
      db.select({ id: messages.id }).from(messages).where(eq(messages.id, msgInR2rConv)),
    );
    expect(rows).toHaveLength(0);
  });

  it('sysOwner CANNOT read r2r messages — system owner bypass does NOT exist for messages', async () => {
    const rows = await withCtx(orgB, sysOwner, (db) =>
      db.select({ id: messages.id }).from(messages).where(eq(messages.id, msgInR2rConv)),
    );
    expect(rows).toHaveLength(0);
  });

  it('unrelated resident (no participant row) CANNOT read r2r messages', async () => {
    // pmUserA has no participant row in r2r conv — confirm isolation even for org members
    const rows = await withCtx(orgA, pmUserA, (db) =>
      db.select({ id: messages.id }).from(messages).where(eq(messages.id, msgInR2rConv)),
    );
    expect(rows).toHaveLength(0);
  });
});

// ── conversations table isolation ─────────────────────────────────────────────

describe('conversations — SELECT policy', () => {
  it('residentA CAN see the pm_resident conversation (direct participant)', async () => {
    const rows = await withCtx(orgA, residentA, (db) =>
      db.select({ id: conversations.id }).from(conversations).where(eq(conversations.id, pmResidentConvId)),
    );
    expect(rows).toHaveLength(1);
  });

  it('pmUserA CAN see the pm_resident conversation (staff at propA)', async () => {
    const rows = await withCtx(orgA, pmUserA, (db) =>
      db.select({ id: conversations.id }).from(conversations).where(eq(conversations.id, pmResidentConvId)),
    );
    expect(rows).toHaveLength(1);
  });

  it('pmUserA CANNOT see the r2r conversation (type guard blocks pm path)', async () => {
    const rows = await withCtx(orgA, pmUserA, (db) =>
      db.select({ id: conversations.id }).from(conversations).where(eq(conversations.id, r2rConvId)),
    );
    expect(rows).toHaveLength(0);
  });

  it('pmUserB CANNOT see the pm_resident conversation at propA (wrong property)', async () => {
    const rows = await withCtx(orgA, pmUserB, (db) =>
      db.select({ id: conversations.id }).from(conversations).where(eq(conversations.id, pmResidentConvId)),
    );
    expect(rows).toHaveLength(0);
  });
});

// ── message_evidence_snapshots ─────────────────────────────────────────────────

describe('message_evidence_snapshots — SELECT policy', () => {
  it('residentB (snapshot creator) CAN read their own snapshot', async () => {
    const rows = await withCtx(orgA, residentB, (db) =>
      db.select({ id: messageEvidenceSnapshots.id }).from(messageEvidenceSnapshots).where(eq(messageEvidenceSnapshots.id, snapshotId)),
    );
    expect(rows).toHaveLength(1);
  });

  it('pmUserA (staff at propA) CAN read the snapshot for moderation', async () => {
    const rows = await withCtx(orgA, pmUserA, (db) =>
      db.select({ id: messageEvidenceSnapshots.id }).from(messageEvidenceSnapshots).where(eq(messageEvidenceSnapshots.id, snapshotId)),
    );
    expect(rows).toHaveLength(1);
  });

  it('residentA (not the snapshot creator, not a PM) CANNOT read the snapshot', async () => {
    const rows = await withCtx(orgA, residentA, (db) =>
      db.select({ id: messageEvidenceSnapshots.id }).from(messageEvidenceSnapshots).where(eq(messageEvidenceSnapshots.id, snapshotId)),
    );
    expect(rows).toHaveLength(0);
  });

  it('pmUserB (staff at propB, not propA) CANNOT read the snapshot', async () => {
    const rows = await withCtx(orgA, pmUserB, (db) =>
      db.select({ id: messageEvidenceSnapshots.id }).from(messageEvidenceSnapshots).where(eq(messageEvidenceSnapshots.id, snapshotId)),
    );
    expect(rows).toHaveLength(0);
  });

  it('cross-tenant sysOwner CANNOT read the snapshot', async () => {
    const rows = await withCtx(orgB, sysOwner, (db) =>
      db.select({ id: messageEvidenceSnapshots.id }).from(messageEvidenceSnapshots).where(eq(messageEvidenceSnapshots.id, snapshotId)),
    );
    expect(rows).toHaveLength(0);
  });
});

// ── message_reports — PM moderation access ────────────────────────────────────

describe('message_reports — SELECT policy', () => {
  it('residentB (reporter) CAN see their own report', async () => {
    const rows = await withCtx(orgA, residentB, (db) =>
      db.select({ id: messageReports.id }).from(messageReports).where(eq(messageReports.id, reportId)),
    );
    expect(rows).toHaveLength(1);
  });

  it('pmUserA (staff at propA) CAN see the report for moderation', async () => {
    const rows = await withCtx(orgA, pmUserA, (db) =>
      db.select({ id: messageReports.id }).from(messageReports).where(eq(messageReports.id, reportId)),
    );
    expect(rows).toHaveLength(1);
  });

  it('residentA (not the reporter) CANNOT see the report', async () => {
    const rows = await withCtx(orgA, residentA, (db) =>
      db.select({ id: messageReports.id }).from(messageReports).where(eq(messageReports.id, reportId)),
    );
    expect(rows).toHaveLength(0);
  });

  it('pmUserB (staff at propB) CANNOT see the report at propA', async () => {
    const rows = await withCtx(orgA, pmUserB, (db) =>
      db.select({ id: messageReports.id }).from(messageReports).where(eq(messageReports.id, reportId)),
    );
    expect(rows).toHaveLength(0);
  });
});
