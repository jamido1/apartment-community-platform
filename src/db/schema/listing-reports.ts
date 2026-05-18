import { check, index, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { organizations } from './organizations';
import { properties } from './properties';
import { users } from './users';
import { listings } from './listings';

export const LISTING_REPORT_STATUSES = ['pending', 'reviewed', 'dismissed'] as const;
export type ListingReportStatus = typeof LISTING_REPORT_STATUSES[number];

export const listingReports = pgTable(
  'listing_reports',
  {
    id:                 uuid('id').primaryKey().defaultRandom(),
    organizationId:     uuid('organization_id').notNull().references(() => organizations.id),
    propertyId:         uuid('property_id').notNull().references(() => properties.id),
    listingId:          uuid('listing_id').notNull().references(() => listings.id),
    reporterUserId:     uuid('reporter_user_id').notNull().references(() => users.id),
    reason:             text('reason').notNull(),
    notes:              text('notes'),
    status:             text('status').notNull().default('pending').$type<ListingReportStatus>(),
    reviewedByUserId:   uuid('reviewed_by_user_id').references(() => users.id),
    reviewedAt:         timestamp('reviewed_at', { withTimezone: true }),
    createdAt:          timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index('idx_listing_reports_org_status').on(t.organizationId, t.status),
    index('idx_listing_reports_listing').on(t.listingId),
    index('idx_listing_reports_reporter').on(t.reporterUserId),
    check('chk_listing_report_status', sql`${t.status} IN ('pending', 'reviewed', 'dismissed')`),
  ],
);

export type ListingReport    = typeof listingReports.$inferSelect;
export type NewListingReport = typeof listingReports.$inferInsert;
