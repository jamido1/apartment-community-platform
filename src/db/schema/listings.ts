import { boolean, check, index, integer, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { organizations } from './organizations';
import { properties } from './properties';
import { users } from './users';
import { listingCategories } from './listing-categories';

export const LISTING_TYPES      = ['for_sale', 'free', 'service', 'sponsored'] as const;
export const LISTING_STATUSES   = ['active', 'reserved', 'sold', 'expired', 'removed'] as const;
export const LISTING_CONDITIONS = ['new', 'like_new', 'good', 'fair', 'poor'] as const;

export type ListingType      = typeof LISTING_TYPES[number];
export type ListingStatus    = typeof LISTING_STATUSES[number];
export type ListingCondition = typeof LISTING_CONDITIONS[number];

export const listings = pgTable(
  'listings',
  {
    id:             uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id').notNull().references(() => organizations.id),
    propertyId:     uuid('property_id').notNull().references(() => properties.id),
    sellerUserId:   uuid('seller_user_id').notNull().references(() => users.id),
    categoryId:     uuid('category_id').references(() => listingCategories.id),
    type:           text('type').notNull().default('for_sale').$type<ListingType>(),
    title:          text('title').notNull(),
    description:    text('description').notNull(),
    priceCents:     integer('price_cents'),
    condition:      text('condition').$type<ListingCondition>(),
    status:         text('status').notNull().default('active').$type<ListingStatus>(),
    isSponsored:    boolean('is_sponsored').notNull().default(false),
    expiresAt:      timestamp('expires_at', { withTimezone: true }),
    createdAt:      timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt:      timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index('idx_listings_property_status').on(t.propertyId, t.status),
    index('idx_listings_org_status').on(t.organizationId, t.status),
    index('idx_listings_seller').on(t.sellerUserId),
    check('chk_listing_type',      sql`${t.type} IN ('for_sale', 'free', 'service', 'sponsored')`),
    check('chk_listing_status',    sql`${t.status} IN ('active', 'reserved', 'sold', 'expired', 'removed')`),
    check('chk_listing_condition', sql`${t.condition} IS NULL OR ${t.condition} IN ('new', 'like_new', 'good', 'fair', 'poor')`),
  ],
);

export type Listing    = typeof listings.$inferSelect;
export type NewListing = typeof listings.$inferInsert;
