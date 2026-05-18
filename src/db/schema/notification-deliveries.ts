import { jsonb, pgEnum, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { organizations } from './organizations';
import { users } from './users';

export const notificationChannelEnum = pgEnum('notification_channel', [
  'push',
  'sms',
  'email',
  'in_app',
]);

export const notificationStatusEnum = pgEnum('notification_status', [
  'pending',
  'sent',
  'failed',
  'skipped',
]);

export const notificationDeliveries = pgTable('notification_deliveries', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull().references(() => organizations.id),
  userId: uuid('user_id').notNull().references(() => users.id),
  channel: notificationChannelEnum('channel').notNull(),
  eventType: text('event_type').notNull(),
  // JSON payload sent to the provider (no PII beyond what the notification contains)
  payload: jsonb('payload').notNull(),
  status: notificationStatusEnum('status').notNull().default('pending'),
  providerMessageId: text('provider_message_id'),
  errorMessage: text('error_message'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  sentAt: timestamp('sent_at', { withTimezone: true }),
  // Context linking — used to associate deliveries with higher-level entities (e.g. announcements)
  contextType: text('context_type'),
  contextId: uuid('context_id'),
  readAt: timestamp('read_at', { withTimezone: true }),
});

export type NotificationDelivery = typeof notificationDeliveries.$inferSelect;
export type NewNotificationDelivery = typeof notificationDeliveries.$inferInsert;
