import { boolean, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { users } from './users';

export const communicationConsents = pgTable('communication_consents', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id),
  // SMS consent is global per user (not per org) — TCPA applies platform-wide
  smsOptIn: boolean('sms_opt_in').notNull().default(false),
  smsOptInAt: timestamp('sms_opt_in_at', { withTimezone: true }),
  smsOptOutAt: timestamp('sms_opt_out_at', { withTimezone: true }),
  // Source of the most recent consent change: 'user_request', 'twilio_stop', 'admin'
  lastChangedBy: text('last_changed_by').notNull().default('user_request'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export type CommunicationConsent = typeof communicationConsents.$inferSelect;
export type NewCommunicationConsent = typeof communicationConsents.$inferInsert;
