import { index, pgTable, primaryKey, uuid } from 'drizzle-orm/pg-core';
import { announcements } from './announcements';
import { units } from './units';

export const announcementUnitTargets = pgTable(
  'announcement_unit_targets',
  {
    announcementId: uuid('announcement_id').notNull().references(() => announcements.id),
    unitId: uuid('unit_id').notNull().references(() => units.id),
  },
  (table) => [
    primaryKey({ columns: [table.announcementId, table.unitId] }),
    index('idx_aut_unit_id').on(table.unitId),
  ],
);
