/// <reference types="node" />
/**
 * One-time script to designate a Clerk user as platform staff (system owner).
 *
 * Handles two cases:
 *   1. User already synced into the users table (Clerk webhook fired) — updates flags
 *   2. User exists in Clerk but not yet in the users table — inserts the row directly
 *
 * Usage:
 *   tsx scripts/bootstrap-system-owner.ts <email> [role]
 *
 * Roles: super_admin (default) | support | billing | read_only
 *
 * Examples:
 *   tsx scripts/bootstrap-system-owner.ts owner@example.com
 *   tsx scripts/bootstrap-system-owner.ts support@example.com support
 *   tsx scripts/bootstrap-system-owner.ts billing@example.com billing
 *
 * Requires DATABASE_URL and CLERK_SECRET_KEY in your environment (or .env file).
 */

import 'dotenv/config';
import { createClerkClient } from '@clerk/backend';
import postgres from 'postgres';
import { SYSTEM_ROLES, type SystemRole } from '../src/db/schema/users';

const USAGE = 'Usage: tsx scripts/bootstrap-system-owner.ts <email> [super_admin|support|billing|read_only]';

const email = process.argv[2]?.trim();
const roleArg = (process.argv[3]?.trim() ?? 'super_admin') as SystemRole;

if (!email) { console.error(USAGE); process.exit(1); }
if (!SYSTEM_ROLES.includes(roleArg)) {
  console.error(`Invalid role "${roleArg}". Must be one of: ${SYSTEM_ROLES.join(', ')}`);
  process.exit(1);
}

const { CLERK_SECRET_KEY, DATABASE_URL } = process.env;
if (!CLERK_SECRET_KEY) { console.error('Missing CLERK_SECRET_KEY env var'); process.exit(1); }
if (!DATABASE_URL)     { console.error('Missing DATABASE_URL env var');     process.exit(1); }

const clerk = createClerkClient({ secretKey: CLERK_SECRET_KEY });
const sql = postgres(DATABASE_URL);

try {
  // ── Step 1: find the user in Clerk ────────────────────────────────────────
  const { data: clerkUsers } = await clerk.users.getUserList({ emailAddress: [email] });
  const clerkUser = clerkUsers[0];

  if (!clerkUser) {
    console.error(`No Clerk account found for "${email}".`);
    console.error('Create the account in the Clerk dashboard first, then re-run this script.');
    process.exit(1);
  }

  const name = [clerkUser.firstName, clerkUser.lastName].filter(Boolean).join(' ') || email;

  // ── Step 2: upsert into users table ───────────────────────────────────────
  // Case A: already synced by webhook → ON CONFLICT updates flags
  // Case B: not yet synced → inserts the row directly
  const [row] = await sql`
    INSERT INTO users (clerk_id, email, name, is_system_owner, system_role)
    VALUES (${clerkUser.id}, ${email}, ${name}, true, ${roleArg})
    ON CONFLICT (clerk_id) DO UPDATE
      SET is_system_owner = true,
          system_role     = EXCLUDED.system_role,
          email           = EXCLUDED.email,
          name            = EXCLUDED.name
    RETURNING id, clerk_id, email, name, is_system_owner, system_role
  `;

  console.log('✓ System staff set:');
  console.log(`  id:          ${row.id}`);
  console.log(`  clerk_id:    ${row.clerk_id}`);
  console.log(`  email:       ${row.email}`);
  console.log(`  name:        ${row.name}`);
  console.log(`  system_role: ${row.system_role}`);
} finally {
  await sql.end();
}
