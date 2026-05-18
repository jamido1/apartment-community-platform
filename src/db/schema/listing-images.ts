import { index, integer, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { listings } from './listings';

export const listingImages = pgTable(
  'listing_images',
  {
    id:        uuid('id').primaryKey().defaultRandom(),
    listingId: uuid('listing_id').notNull().references(() => listings.id, { onDelete: 'cascade' }),
    imageKey:  text('image_key').notNull(),
    position:  integer('position').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index('idx_listing_images_listing').on(t.listingId, t.position),
  ],
);

export type ListingImage    = typeof listingImages.$inferSelect;
export type NewListingImage = typeof listingImages.$inferInsert;
