import { check, index, integer, pgTable, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { organizations } from './organizations';
import { users } from './users';
import { listingTransactions } from './listing-transactions';

export const ratings = pgTable(
  'ratings',
  {
    id:             uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id').notNull().references(() => organizations.id),
    transactionId:  uuid('transaction_id').notNull().references(() => listingTransactions.id),
    raterUserId:    uuid('rater_user_id').notNull().references(() => users.id),
    ratedUserId:    uuid('rated_user_id').notNull().references(() => users.id),
    stars:          integer('stars').notNull(),
    comment:        text('comment'),
    createdAt:      timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index('idx_ratings_rated_user').on(t.ratedUserId),
    index('idx_ratings_org').on(t.organizationId),
    unique('uq_rating_per_rater_transaction').on(t.transactionId, t.raterUserId),
    check('chk_rating_stars', sql`${t.stars} >= 1 AND ${t.stars} <= 5`),
  ],
);

export type Rating    = typeof ratings.$inferSelect;
export type NewRating = typeof ratings.$inferInsert;
