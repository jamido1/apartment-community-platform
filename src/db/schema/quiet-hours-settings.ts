import { integer, pgTable, unique, uuid } from 'drizzle-orm/pg-core';
import { organizations } from './organizations';
import { users } from './users';

export const quietHoursSettings = pgTable(
  'quiet_hours_settings',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id').notNull().references(() => organizations.id),
    userId: uuid('user_id').notNull().references(() => users.id),
    // Start and end stored as minutes-since-midnight in the user's local timezone.
    // Frontend is responsible for timezone conversion; we store the intent.
    startMinute: integer('start_minute').notNull().default(1320), // 22:00
    endMinute: integer('end_minute').notNull().default(480),     // 08:00
  },
  (table) => [unique('uq_quiet_hours_user_org').on(table.userId, table.organizationId)],
);

export type QuietHoursSetting = typeof quietHoursSettings.$inferSelect;
export type NewQuietHoursSetting = typeof quietHoursSettings.$inferInsert;
