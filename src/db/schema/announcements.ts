import { check, index, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { organizations } from './organizations';
import { properties } from './properties';
import { buildings } from './buildings';
import { announcementBroadcasts } from './announcement-broadcasts';

export const announcements = pgTable(
  'announcements',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    broadcastId: uuid('broadcast_id').notNull().references(() => announcementBroadcasts.id),
    organizationId: uuid('organization_id').notNull().references(() => organizations.id),
    propertyId: uuid('property_id').notNull().references(() => properties.id),
    // Non-null only for building-level targeting
    buildingId: uuid('building_id').references(() => buildings.id),
    status: text('status').notNull().default('draft'),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_announcements_broadcast_id').on(table.broadcastId),
    index('idx_announcements_property_status').on(table.propertyId, table.status),
    index('idx_announcements_org_status').on(table.organizationId, table.status),
    check(
      'chk_announcement_status',
      sql`${table.status} IN ('draft','scheduled','sending','sent','canceled')`,
    ),
  ],
);

export type Announcement = typeof announcements.$inferSelect;
export type NewAnnouncement = typeof announcements.$inferInsert;
