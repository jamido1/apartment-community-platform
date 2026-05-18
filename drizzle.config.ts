import { defineConfig } from 'drizzle-kit';
import 'dotenv/config';

const migratorUrl = process.env['DATABASE_MIGRATOR_URL'] ?? process.env['DATABASE_URL'];

if (!migratorUrl) {
  throw new Error(
    'DATABASE_URL is not set. Copy .env.example to .env and fill in the value before running db commands.',
  );
}

export default defineConfig({
  schema: './src/db/schema/index.ts',
  out: './drizzle/migrations',
  dialect: 'postgresql',
  dbCredentials: {
    url: migratorUrl,
  },
  verbose: true,
  strict: true,
});
