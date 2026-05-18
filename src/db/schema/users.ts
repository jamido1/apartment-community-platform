import { boolean, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

export const SYSTEM_ROLES = ['super_admin', 'support', 'billing', 'read_only'] as const;
export type SystemRole = typeof SYSTEM_ROLES[number];

export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  clerkId: text('clerk_id').notNull().unique(),
  email: text('email').notNull(),
  name: text('name').notNull(),
  phone: text('phone'),
  isSystemOwner: boolean('is_system_owner').notNull().default(false),
  systemRole: text('system_role').$type<SystemRole>(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;
