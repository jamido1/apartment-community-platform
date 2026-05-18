import { index, integer, numeric, pgTable, smallint, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { organizations } from './organizations';
import { properties } from './properties';
import { buildings } from './buildings';

export const units = pgTable(
  'units',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id').notNull().references(() => organizations.id),
    propertyId: uuid('property_id').notNull().references(() => properties.id),
    buildingId: uuid('building_id').references(() => buildings.id),
    unitNumber: text('unit_number').notNull(),
    beds: smallint('beds').notNull(),
    baths: numeric('baths', { precision: 3, scale: 1 }).notNull(),
    squareFeet: integer('square_feet'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
  },
  (table) => [index('idx_units_property_id').on(table.propertyId)],
);

export type Unit = typeof units.$inferSelect;
export type NewUnit = typeof units.$inferInsert;
