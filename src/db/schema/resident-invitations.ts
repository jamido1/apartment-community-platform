import { check, index, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { organizations } from './organizations';
import { properties } from './properties';
import { units } from './units';
import { users } from './users';

export const residentInvitations = pgTable(
  'resident_invitations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id').notNull().references(() => organizations.id),
    propertyId: uuid('property_id').notNull().references(() => properties.id),
    unitId: uuid('unit_id').references(() => units.id),
    inviteeEmail: text('invitee_email'),
    inviteePhone: text('invitee_phone'),
    inviteeName: text('invitee_name').notNull(),
    inviterUserId: uuid('inviter_user_id').references(() => users.id),
    token: text('token').notNull().unique(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    status: text('status').notNull().default('pending'),
    sentVia: text('sent_via').array().notNull().default(sql`'{}'::text[]`),
    acceptedAt: timestamp('accepted_at', { withTimezone: true }),
    acceptedByUserId: uuid('accepted_by_user_id').references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_resident_invitations_token').on(table.token),
    index('idx_resident_invitations_property_status').on(table.propertyId, table.status),
    check(
      'chk_resident_invitation_status',
      sql`${table.status} IN ('pending', 'accepted', 'revoked', 'expired')`,
    ),
  ],
);

export type ResidentInvitation = typeof residentInvitations.$inferSelect;
export type NewResidentInvitation = typeof residentInvitations.$inferInsert;
