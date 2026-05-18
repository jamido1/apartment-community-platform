import { check, index, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { organizations } from './organizations';
import { users } from './users';
import { properties } from './properties';

export const propertyStaffAssignments = pgTable(
  'property_staff_assignments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id').notNull().references(() => organizations.id),
    userId: uuid('user_id').notNull().references(() => users.id),
    propertyId: uuid('property_id').notNull().references(() => properties.id),
    propertyRole: text('property_role').notNull(),
    assignedAt: timestamp('assigned_at', { withTimezone: true }).defaultNow().notNull(),
    assignedByUserId: uuid('assigned_by_user_id').references(() => users.id),
  },
  (table) => [
    index('idx_psa_user_id').on(table.userId),
    check('chk_psa_property_role', sql.raw(`property_role IN ('manager', 'agent', 'viewer')`)),
  ],
);

export type PropertyStaffAssignment = typeof propertyStaffAssignments.$inferSelect;
export type NewPropertyStaffAssignment = typeof propertyStaffAssignments.$inferInsert;
