import { index, integer, pgTable, primaryKey, timestamp, uuid } from 'drizzle-orm/pg-core';
import { users } from './users';
import { properties } from './properties';

export const prohibitedItemsAcknowledgments = pgTable(
  'prohibited_items_acknowledgments',
  {
    userId:         uuid('user_id').notNull().references(() => users.id),
    propertyId:     uuid('property_id').notNull().references(() => properties.id),
    version:        integer('version').notNull().default(1),
    acknowledgedAt: timestamp('acknowledged_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.propertyId] }),
    index('idx_pia_property').on(t.propertyId),
  ],
);

export type ProhibitedItemsAcknowledgment    = typeof prohibitedItemsAcknowledgments.$inferSelect;
export type NewProhibitedItemsAcknowledgment = typeof prohibitedItemsAcknowledgments.$inferInsert;
