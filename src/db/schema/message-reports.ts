import { check, index, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { organizations } from './organizations';
import { properties } from './properties';
import { users } from './users';
import { messages } from './messages';
import { conversations } from './conversations';

export const messageReports = pgTable(
  'message_reports',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    messageId: uuid('message_id').notNull().references(() => messages.id),
    conversationId: uuid('conversation_id').notNull().references(() => conversations.id),
    organizationId: uuid('organization_id').notNull().references(() => organizations.id),
    propertyId: uuid('property_id').notNull().references(() => properties.id),
    reporterUserId: uuid('reporter_user_id').notNull().references(() => users.id),
    reason: text('reason').notNull(),
    status: text('status').notNull().default('pending'),
    reviewedByUserId: uuid('reviewed_by_user_id').references(() => users.id),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_reports_org_property_status').on(table.organizationId, table.propertyId, table.status),
    check('chk_report_status', sql`${table.status} IN ('pending', 'reviewed', 'dismissed')`),
  ],
);

export type MessageReport = typeof messageReports.$inferSelect;
export type NewMessageReport = typeof messageReports.$inferInsert;
