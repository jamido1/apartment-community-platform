import { index, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { organizations } from './organizations';
import { properties } from './properties';
import { users } from './users';

export const marketplaceUserBans = pgTable(
  'marketplace_user_bans',
  {
    id:              uuid('id').primaryKey().defaultRandom(),
    organizationId:  uuid('organization_id').notNull().references(() => organizations.id),
    propertyId:      uuid('property_id').references(() => properties.id),
    bannedUserId:    uuid('banned_user_id').notNull().references(() => users.id),
    bannedByUserId:  uuid('banned_by_user_id').notNull().references(() => users.id),
    reason:          text('reason').notNull(),
    expiresAt:       timestamp('expires_at', { withTimezone: true }),
    createdAt:       timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index('idx_mban_org_user').on(t.organizationId, t.bannedUserId),
  ],
);

export type MarketplaceUserBan    = typeof marketplaceUserBans.$inferSelect;
export type NewMarketplaceUserBan = typeof marketplaceUserBans.$inferInsert;
