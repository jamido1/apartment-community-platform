import { boolean, check, index, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { organizations } from './organizations';
import { users } from './users';

export const announcementBroadcasts = pgTable(
  'announcement_broadcasts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id').notNull().references(() => organizations.id),
    senderUserId: uuid('sender_user_id').notNull().references(() => users.id),
    title: text('title').notNull(),
    body: text('body').notNull(),
    imageUrl: text('image_url'),
    isSponsored: boolean('is_sponsored').notNull().default(false),
    sponsorLabel: text('sponsor_label'),
    // Channels the PM wants to use; SMS for invited residents is added automatically
    channels: text('channels').array().notNull().default(sql`ARRAY['push','email']::text[]`),
    scheduledFor: timestamp('scheduled_for', { withTimezone: true }),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    status: text('status').notNull().default('draft'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_ann_broadcasts_org_status').on(table.organizationId, table.status),
    index('idx_ann_broadcasts_scheduled').on(table.scheduledFor),
    check(
      'chk_broadcast_status',
      sql`${table.status} IN ('draft','scheduled','sending','sent','canceled')`,
    ),
  ],
);

export type AnnouncementBroadcast = typeof announcementBroadcasts.$inferSelect;
export type NewAnnouncementBroadcast = typeof announcementBroadcasts.$inferInsert;
