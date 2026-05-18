import { check, index, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { organizations } from './organizations';
import { users } from './users';

export const invitations = pgTable(
  'invitations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id').notNull().references(() => organizations.id),
    inviteeEmail: text('invitee_email').notNull(),
    inviteeName: text('invitee_name'),
    orgRole: text('org_role').notNull(),
    propertyAssignmentsJson: jsonb('property_assignments_json'),
    inviterUserId: uuid('inviter_user_id').references(() => users.id),
    token: text('token').notNull().unique(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    status: text('status').notNull().default('pending'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    acceptedAt: timestamp('accepted_at', { withTimezone: true }),
    acceptedByUserId: uuid('accepted_by_user_id').references(() => users.id),
  },
  (table) => [
    index('idx_invitations_token').on(table.token),
    index('idx_invitations_email_status').on(table.inviteeEmail, table.status),
    check('chk_invitation_org_role', sql.raw(`org_role IN ('admin', 'regional', 'staff')`)),
    check('chk_invitation_status', sql.raw(`status IN ('pending', 'accepted', 'revoked', 'expired')`)),
  ],
);

export type Invitation = typeof invitations.$inferSelect;
export type NewInvitation = typeof invitations.$inferInsert;

export type PropertyAssignmentJson = {
  propertyId: string;
  propertyRole: 'manager' | 'agent' | 'viewer';
};
