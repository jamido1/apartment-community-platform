import { boolean, pgTable, unique, uuid } from 'drizzle-orm/pg-core';
import { organizations } from './organizations';
import { properties } from './properties';
import { users } from './users';

export const notificationPreferences = pgTable(
  'notification_preferences',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id').notNull().references(() => organizations.id),
    userId: uuid('user_id').notNull().references(() => users.id),
    propertyId: uuid('property_id').notNull().references(() => properties.id),
    // defaults: push on, SMS off, email on
    channelAnnouncementsPush: boolean('channel_announcements_push').notNull().default(true),
    channelAnnouncementsSms: boolean('channel_announcements_sms').notNull().default(false),
    channelAnnouncementsEmail: boolean('channel_announcements_email').notNull().default(true),
    channelMessagesPush: boolean('channel_messages_push').notNull().default(true),
    channelMessagesSms: boolean('channel_messages_sms').notNull().default(false),
    channelMarketplacePush: boolean('channel_marketplace_push').notNull().default(true),
  },
  (table) => [unique('uq_notif_prefs_user_property').on(table.userId, table.propertyId)],
);

export type NotificationPreferences = typeof notificationPreferences.$inferSelect;
export type NewNotificationPreferences = typeof notificationPreferences.$inferInsert;
