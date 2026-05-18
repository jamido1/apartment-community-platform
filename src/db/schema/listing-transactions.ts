import { check, index, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { organizations } from './organizations';
import { users } from './users';
import { listings } from './listings';

export const TRANSACTION_STATUSES = ['pending', 'completed', 'canceled'] as const;
export type TransactionStatus = typeof TRANSACTION_STATUSES[number];

export const listingTransactions = pgTable(
  'listing_transactions',
  {
    id:             uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id').notNull().references(() => organizations.id),
    listingId:      uuid('listing_id').notNull().references(() => listings.id),
    sellerUserId:   uuid('seller_user_id').notNull().references(() => users.id),
    buyerUserId:    uuid('buyer_user_id').notNull().references(() => users.id),
    status:         text('status').notNull().default('pending').$type<TransactionStatus>(),
    createdAt:      timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt:      timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index('idx_ltr_org_listing').on(t.organizationId, t.listingId),
    index('idx_ltr_seller_buyer').on(t.sellerUserId, t.buyerUserId),
    check('chk_transaction_status', sql`${t.status} IN ('pending', 'completed', 'canceled')`),
  ],
);

export type ListingTransaction    = typeof listingTransactions.$inferSelect;
export type NewListingTransaction = typeof listingTransactions.$inferInsert;
