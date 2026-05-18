import { index, jsonb, pgTable, timestamp, uuid } from 'drizzle-orm/pg-core';
import { organizations } from './organizations';
import { properties } from './properties';
import { users } from './users';
import { conversations } from './conversations';
import { messageReports } from './message-reports';

export const messageEvidenceSnapshots = pgTable(
  'message_evidence_snapshots',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    reportId: uuid('report_id').notNull().references(() => messageReports.id, { onDelete: 'cascade' }),
    conversationId: uuid('conversation_id').notNull().references(() => conversations.id),
    organizationId: uuid('organization_id').notNull().references(() => organizations.id),
    propertyId: uuid('property_id').notNull().references(() => properties.id),
    snapshotCreatedByUserId: uuid('snapshot_created_by_user_id').notNull().references(() => users.id),
    // Array of { id, body, senderUserId, createdAt } — captured at report time by the reporter
    snapshotJson: jsonb('snapshot_json').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_mes_report_id').on(table.reportId),
  ],
);

export type MessageEvidenceSnapshot = typeof messageEvidenceSnapshots.$inferSelect;
export type NewMessageEvidenceSnapshot = typeof messageEvidenceSnapshots.$inferInsert;
