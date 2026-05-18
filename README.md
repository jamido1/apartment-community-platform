# Apartment Community Platform — API

Backend for a multi-tenant SaaS connecting property managers and residents. Serves the resident mobile app (React Native), the PM web app (Next.js), and the system-owner web app.

## Tech stack

Node.js 20 · NestJS 10 · PostgreSQL 16 (Neon) · Drizzle ORM · Clerk · Ably · FCM/APNS · Twilio · Resend · Cloudflare R2 · Inngest · Upstash Redis · Stripe · Sentry · Fly.io

## Local development setup

### 1. Prerequisites

- Node.js 20+
- pnpm 9+ (`npm install -g pnpm`)
- A PostgreSQL 16 database (Neon free tier works: https://neon.tech)
- A Clerk application (https://clerk.com)

### 2. Clone and install

```bash
git clone https://github.com/jamido1/apartment-community-platform.git
cd apartment-community-platform
pnpm install
```

### 3. Configure environment

```bash
cp .env.example .env
```

Open `.env` and fill in the required values:

| Variable | Where to find it | Required |
|---|---|---|
| `DATABASE_URL` | Neon dashboard → Connection string | Yes |
| `CLERK_SECRET_KEY` | Clerk dashboard → API Keys → Secret key | Yes |
| `APP_URL` | `http://localhost:3000` for local dev | Yes |

Optional variables that gate specific features:

| Variable | Feature |
|---|---|
| `RESEND_API_KEY` | Invitation and notification emails |
| `RESEND_FROM_ADDRESS` | Sender address for all outbound emails |
| `RESEND_WEBHOOK_SECRET` | Resend delivery status webhooks |
| `TWILIO_ACCOUNT_SID` | SMS notifications |
| `TWILIO_AUTH_TOKEN` | SMS notifications |
| `TWILIO_PHONE_NUMBER` | SMS sender number |
| `ABLY_API_KEY` | Real-time messaging (Ably Channels) |
| `UPSTASH_REDIS_REST_URL` | Rate limiting (messaging, announcements) |
| `UPSTASH_REDIS_REST_TOKEN` | Rate limiting |
| `FIREBASE_PROJECT_ID` | Android + Web Push notifications |
| `FIREBASE_CLIENT_EMAIL` | FCM push notifications |
| `FIREBASE_PRIVATE_KEY` | FCM push notifications |
| `APNS_KEY_ID` | iOS push notifications |
| `APNS_TEAM_ID` | iOS push notifications |
| `APNS_PRIVATE_KEY_PATH` | iOS push notifications |
| `APNS_TOPIC` | iOS bundle ID, e.g. `com.yourcompany.app` |
| `INNGEST_EVENT_KEY` | Inngest background jobs (production) |
| `INNGEST_SIGNING_KEY` | Inngest webhook signature verification |
| `SENTRY_DSN` | Error monitoring |
| `R2_ACCOUNT_ID` | Cloudflare R2 file storage |
| `R2_ACCESS_KEY_ID` | R2 file storage |
| `R2_SECRET_ACCESS_KEY` | R2 file storage |
| `R2_BUCKET_NAME` | R2 bucket name |
| `R2_PUBLIC_URL` | Public CDN URL for R2 objects |
| `STRIPE_SECRET_KEY` | Billing (not yet implemented) |
| `STRIPE_WEBHOOK_SECRET` | Stripe webhooks (not yet implemented) |
| `VAPID_PUBLIC_KEY` | Web Push notifications |
| `VAPID_PRIVATE_KEY` | Web Push notifications |

### 4. Run database migrations

```bash
pnpm db:migrate
```

This applies all pending migrations in order:

| Migration | Contents |
|---|---|
| `0000_many_hydra` | Foundation schema: organizations, users, memberships, properties, buildings, units, assignments, invitations, audit logs |
| `0001_rls_foundation` | RLS policies on `organization_memberships` with `FORCE ROW LEVEL SECURITY` |
| `0002_feature1_schema` | Indexes, constraints, and check constraints for Feature 1 tables |
| `0003_feature1_rls` | RLS policies for properties, buildings, units, assignments, audit logs, invitations |
| `0004_notifications` | Device tokens, notification logs, communication consents, webhook events |
| `0005_messaging` | Conversations, participants, messages, reports, evidence snapshots + all RLS policies |
| `0006_messaging_seed` | System bot user (`00000000-0000-0000-0000-000000000001`) required for auto-replies |
| `0007_fix_rls_org_cast` | Fixes `conv_insert` / `cp_insert` RLS policies to use `NULLIF` for safe empty-string org context |
| `0008_system_role` | Adds `system_role` column to `users` for platform staff differentiation |

> **Note on RLS:** Several tables use `FORCE ROW LEVEL SECURITY`, which applies policies even to the table owner role. The application's DB user must **not** be a PostgreSQL superuser — superusers bypass RLS unconditionally. See `ARCHITECTURE.md` for the recommended Neon role setup.

### 5. Bootstrap the system owner

The platform operator account must be created manually after the first deploy:

```bash
# The user must already have a Clerk account (created via Clerk dashboard)
pnpm bootstrap:owner owner@yourcompany.com              # defaults to super_admin
pnpm bootstrap:owner support@yourcompany.com support
pnpm bootstrap:owner billing@yourcompany.com billing
pnpm bootstrap:owner readonly@yourcompany.com read_only
```

Available roles: `super_admin` · `support` · `billing` · `read_only`

The script handles both cases: user already synced to the DB (Clerk webhook fired) and not yet synced (inserts directly with `is_system_owner = true`). Safe to run multiple times — idempotent.

### 6. Start the development server

```bash
pnpm start:dev
```

The API is available at `http://localhost:3000/api`.

Check the server is healthy:
```bash
curl http://localhost:3000/api/health
# {"status":"ok","db":"ok","uptime":3.14}
```

## Available scripts

| Script | Purpose |
|---|---|
| `pnpm start:dev` | Start with file-watching |
| `pnpm build` | Compile for production (webpack) |
| `pnpm start` | Run compiled output |
| `pnpm test` | Run full Vitest test suite |
| `pnpm test:unit` | Unit tests only (`src/`) |
| `pnpm test:e2e` | E2E tests only (`test/e2e/`) |
| `pnpm test:integration` | Integration/RLS tests (requires live DB) |
| `pnpm test:watch` | Watch mode |
| `pnpm test:coverage` | Coverage report (70% threshold) |
| `pnpm typecheck` | Type-check without emitting |
| `pnpm lint` | ESLint |
| `pnpm lint:fix` | ESLint with auto-fix |
| `pnpm format` | Prettier |
| `pnpm db:generate` | Generate Drizzle migration from schema changes |
| `pnpm db:migrate` | Apply pending migrations |
| `pnpm db:studio` | Open Drizzle Studio (DB browser) |
| `pnpm bootstrap:owner` | Designate a Clerk user as platform staff |

## Running tests

```bash
pnpm test               # all tests, single run
pnpm test:watch         # re-run on change
pnpm test:coverage      # with v8 coverage (70% threshold)
pnpm test:integration   # RLS and tenant isolation tests (requires DATABASE_URL)
```

Unit and e2e tests do **not** require a running database — all DB interactions are mocked. Integration tests (`test/integration/`) run against a real database and are skipped in CI unless `DATABASE_URL` is set.

## Deployment (Fly.io)

### First deploy

```bash
fly launch --no-deploy   # creates the app from fly.toml
fly secrets set \
  DATABASE_URL="postgresql://..." \
  CLERK_SECRET_KEY="sk_live_..." \
  APP_URL="https://your-app.fly.dev"
fly deploy
```

### Subsequent deploys

```bash
fly deploy
```

### Running migrations on Fly.io

Run migrations from your local machine with `DATABASE_URL` pointing at the production Neon instance using the `migrator` role (which has `BYPASSRLS`):

```bash
DATABASE_URL="postgresql://migrator:password@..." pnpm db:migrate
```

## Project structure

```
src/
├── auth/               Clerk JWT verification, user provisioning, membership check
├── common/
│   ├── guards/         BearerAuthGuard (resident routes), OrgRoleGuard (PM routes)
│   ├── interceptors/   LoggingInterceptor — binds user_id/org_id into request logs
│   └── parse-body.ts   Zod request body validation helper
├── config/             Zod env schema and validation
├── context/            AsyncLocalStorage RequestContext (tenant context per request)
├── db/
│   ├── migrations/     SQL migration files (0000–0008)
│   ├── schema/         Drizzle table definitions (one file per table)
│   └── database.service.ts   Connection pool + withTenantContext / withResidentContext / withOrgContext
├── health/             GET /api/health — unauthenticated liveness check
├── sentry/             SentryExceptionFilter — tag errors with org/user context
├── templates/          Email templates (invitation emails, notification emails)
│
│   ── Feature 1 ─────────────────────────────────────────────────────────
├── signup/             POST /api/signup/organization — self-service PM onboarding
├── organizations/      /api/organizations — org settings, team management
├── properties/         /api/properties — properties, units, CSV bulk import
├── invitations/        /api/invitations — invite/accept/revoke team members
├── audit/              Audit log service (append-only, no controller)
│
│   ── Feature 2 ─────────────────────────────────────────────────────────
├── residents/          /api/residents — resident profiles, unit assignments
│
│   ── Feature 3 ─────────────────────────────────────────────────────────
├── notifications/      FCM/APNS/SMS/Email/InApp providers, device token registration
├── webhooks/           Clerk / Twilio / Resend / Stripe inbound webhook handlers
├── jobs/               Inngest client, function registry (fanout, deliver, auto-reply)
│
│   ── Feature 4 ─────────────────────────────────────────────────────────
├── announcements/      /api/announcements — broadcast to org/property with async fanout
│
│   ── Feature 5 ─────────────────────────────────────────────────────────
└── messaging/          Conversations, messages, moderation, Ably real-time, auto-reply

scripts/
└── bootstrap-system-owner.ts   One-time platform staff provisioning script
```

## API endpoints

### Feature 1 — Orgs, Properties, Units, PM Staff

| Method | Path | Auth | Description |
|---|---|---|---|
| `POST` | `/api/signup/organization` | Bearer (no org) | Self-service org creation |
| `GET` | `/api/organizations` | Bearer + org | Get current org |
| `PATCH` | `/api/organizations` | Bearer + org (owner) | Update org settings |
| `POST` | `/api/organizations/transfer-ownership` | Bearer + org (owner) | Transfer ownership |
| `GET` | `/api/organizations/team` | Bearer + org | List team members |
| `PATCH` | `/api/organizations/team/:userId` | Bearer + org (owner/admin) | Update member role/assignments |
| `DELETE` | `/api/organizations/team/:userId` | Bearer + org (owner/admin) | Remove team member |
| `GET` | `/api/properties` | Bearer + org | List properties |
| `POST` | `/api/properties` | Bearer + org (owner/admin) | Create property |
| `GET` | `/api/properties/:id` | Bearer + org | Get property |
| `PATCH` | `/api/properties/:id` | Bearer + org (manager+) | Update property |
| `DELETE` | `/api/properties/:id` | Bearer + org (owner/admin) | Archive property |
| `POST` | `/api/properties/:id/units` | Bearer + org (manager+) | Add unit |
| `POST` | `/api/properties/:id/units/bulk` | Bearer + org (manager+) | Bulk import units (CSV) |
| `POST` | `/api/invitations` | Bearer + org (owner/admin) | Send invitation |
| `POST` | `/api/invitations/:token/accept` | Bearer (no org) | Accept invitation |
| `DELETE` | `/api/invitations/:id` | Bearer + org (owner/admin) | Revoke invitation |

### Feature 2 — Residents

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/api/residents` | Bearer + org | List residents at org |
| `GET` | `/api/residents/:id` | Bearer + org | Get resident profile |
| `PATCH` | `/api/residents/:id` | Bearer + org (manager+) | Update resident |
| `DELETE` | `/api/residents/:id` | Bearer + org (owner/admin) | Offboard resident |
| `GET` | `/api/me` | Bearer | Resident's own profile |
| `PATCH` | `/api/me` | Bearer | Update own profile |

### Feature 3 — Notifications

| Method | Path | Auth | Description |
|---|---|---|---|
| `POST` | `/api/me/device-tokens` | Bearer | Register push token |
| `DELETE` | `/api/me/device-tokens` | Bearer | Deregister push token |
| `POST` | `/api/webhooks/clerk` | None (sig verified) | Clerk user lifecycle events |
| `POST` | `/api/webhooks/twilio` | None (sig verified) | Twilio STOP/START consent |
| `POST` | `/api/webhooks/resend` | None (sig verified) | Resend delivery status |

### Feature 4 — Announcements

| Method | Path | Auth | Description |
|---|---|---|---|
| `POST` | `/api/announcements` | Bearer + org (manager+) | Create and send announcement |
| `GET` | `/api/announcements` | Bearer + org | List org announcements |
| `GET` | `/api/announcements/:id` | Bearer + org | Get announcement |
| `GET` | `/api/me/announcements` | Bearer | Resident's announcement feed |

### Feature 5 — Messaging

| Method | Path | Auth | Description |
|---|---|---|---|
| `POST` | `/api/me/conversations` | Bearer | Start a conversation |
| `GET` | `/api/me/conversations` | Bearer | List resident's conversations |
| `GET` | `/api/me/conversations/:id` | Bearer | Get conversation details |
| `GET` | `/api/me/conversations/:id/messages` | Bearer | Paginated message history |
| `POST` | `/api/me/conversations/:id/messages` | Bearer | Send a message |
| `PATCH` | `/api/me/messages/:msgId` | Bearer | Edit own message (5-min window) |
| `DELETE` | `/api/me/messages/:msgId` | Bearer | Soft-delete own message |
| `POST` | `/api/me/messages/:msgId/report` | Bearer | Report a message |
| `POST` | `/api/me/reports/:reportId/snapshot` | Bearer | Attach evidence snapshot |
| `POST` | `/api/me/ably-token` | Bearer | Get Ably token for real-time |
| `POST` | `/api/me/attachments/upload-url` | Bearer | Get R2 presigned upload URL |
| `GET` | `/api/organizations/conversations` | Bearer + org | List PM conversations |
| `GET` | `/api/organizations/conversations/:id` | Bearer + org | Get conversation |
| `GET` | `/api/organizations/conversations/:id/messages` | Bearer + org | Message history |
| `POST` | `/api/organizations/conversations/:id/messages` | Bearer + org | PM sends a message |
| `PATCH` | `/api/organizations/conversations/:id/messages/:msgId` | Bearer + org | PM moderates a message |
| `GET` | `/api/organizations/message-reports` | Bearer + org | List message reports |
| `PATCH` | `/api/organizations/message-reports/:reportId` | Bearer + org | Review/dismiss report |
| `GET` | `/api/organizations/reports/:reportId/snapshot` | Bearer + org | Read evidence snapshot |
| `POST` | `/api/ably-token` | Bearer + org | PM Ably token for real-time |

See `ARCHITECTURE.md` for a deeper explanation of the multi-tenancy model, RLS design, and repository pattern.
