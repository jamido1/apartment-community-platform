import { check, index, pgTable, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { organizations } from './organizations';
import { properties } from './properties';
import { users } from './users';
import { conversations } from './conversations';

export const conversationParticipants = pgTable(
  'conversation_participants',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    conversationId: uuid('conversation_id').notNull().references(() => conversations.id, { onDelete: 'cascade' }),
    organizationId: uuid('organization_id').notNull().references(() => organizations.id),
    propertyId: uuid('property_id').notNull().references(() => properties.id),
    userId: uuid('user_id').notNull().references(() => users.id),
    participantType: text('participant_type').notNull().default('resident'),
    lastReadAt: timestamp('last_read_at', { withTimezone: true }),
    joinedAt: timestamp('joined_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique('uq_participant').on(table.conversationId, table.userId),
    index('idx_cp_user_id').on(table.userId),
    index('idx_cp_conversation_id').on(table.conversationId),
    check('chk_participant_type', sql`${table.participantType} IN ('resident', 'pm_team')`),
  ],
);

export type ConversationParticipant = typeof conversationParticipants.$inferSelect;
export type NewConversationParticipant = typeof conversationParticipants.$inferInsert;
