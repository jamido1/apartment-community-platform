import { check, index, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { organizations } from './organizations';
import { properties } from './properties';
import { units } from './units';
import { users } from './users';
import { residentInvitations } from './resident-invitations';

export const residentMemberships = pgTable(
  'resident_memberships',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id').notNull().references(() => organizations.id),
    userId: uuid('user_id').notNull().references(() => users.id),
    propertyId: uuid('property_id').notNull().references(() => properties.id),
    unitId: uuid('unit_id').references(() => units.id),
    // Contact details carried from the add-resident call; used when (re)sending invitations.
    inviteeEmail: text('invitee_email'),
    inviteePhone: text('invitee_phone'),
    inviteeName: text('invitee_name').notNull().default(''),
    status: text('status').notNull().default('invited'),
    invitationId: uuid('invitation_id').references(() => residentInvitations.id),
    invitedAt: timestamp('invited_at', { withTimezone: true }).defaultNow().notNull(),
    activatedAt: timestamp('activated_at', { withTimezone: true }),
    deactivatedAt: timestamp('deactivated_at', { withTimezone: true }),
    moveOutGraceUntil: timestamp('move_out_grace_until', { withTimezone: true }),
  },
  (table) => [
    index('idx_resident_memberships_property_status').on(table.propertyId, table.status),
    index('idx_resident_memberships_user_status').on(table.userId, table.status),
    check(
      'chk_resident_membership_status',
      sql`${table.status} IN ('invited', 'active', 'moved_out', 'revoked')`,
    ),
  ],
);

export type ResidentMembership = typeof residentMemberships.$inferSelect;
export type NewResidentMembership = typeof residentMemberships.$inferInsert;
