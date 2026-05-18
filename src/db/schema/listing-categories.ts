import { pgTable, text, uuid } from 'drizzle-orm/pg-core';

export const listingCategories = pgTable('listing_categories', {
  id:   uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  slug: text('slug').notNull().unique(),
});

export type ListingCategory    = typeof listingCategories.$inferSelect;
export type NewListingCategory = typeof listingCategories.$inferInsert;
