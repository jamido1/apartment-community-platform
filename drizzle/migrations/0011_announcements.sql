-- Feature 4: Announcements
--
-- 1. Extend notification_deliveries with context + read-receipt columns
-- 2. Fix notification_deliveries UPDATE policy (too-broad open-path)
-- 3. announcement_broadcasts — one row per PM broadcast action
-- 4. announcements — one row per property per broadcast
-- 5. announcement_unit_targets — optional unit-level targeting
-- RLS on announcements and announcement_broadcasts uses org context only
-- (residents access announcements through a dedicated resident endpoint enforced at app layer)

-- ── notification_deliveries: new columns ──────────────────────────────────────

ALTER TABLE notification_deliveries
  ADD COLUMN IF NOT EXISTS context_type TEXT,
  ADD COLUMN IF NOT EXISTS context_id   UUID,
  ADD COLUMN IF NOT EXISTS read_at      TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_nd_context
  ON notification_deliveries(context_type, context_id)
  WHERE context_type IS NOT NULL;

-- ── notification_deliveries: fix UPDATE RLS ───────────────────────────────────
-- The original nd_update policy allows update whenever org_id = '' which
-- covers both Inngest jobs AND residents (withResidentContext also sets org_id = '').
-- Replace with three separate policies that distinguish the three callers.

DROP POLICY IF EXISTS notif_deliveries_update ON notification_deliveries;

-- PM/admin path: org context is set
CREATE POLICY nd_pm_update ON notification_deliveries
  FOR UPDATE
  USING (
    organization_id = NULLIF(current_setting('app.current_org_id', true), '')::uuid
  );

-- Resident path: user_id is set, org_id is empty (withResidentContext)
-- Residents can only update their own rows (e.g. setting read_at)
CREATE POLICY nd_resident_update ON notification_deliveries
  FOR UPDATE
  USING (
    NULLIF(current_setting('app.current_org_id',  true), '') IS NULL
    AND NULLIF(current_setting('app.current_user_id', true), '') IS NOT NULL
    AND user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid
  );

-- Inngest open-path: both org_id and user_id are unset (direct db.db access)
CREATE POLICY nd_inngest_update ON notification_deliveries
  FOR UPDATE
  USING (
    NULLIF(current_setting('app.current_org_id',  true), '') IS NULL
    AND NULLIF(current_setting('app.current_user_id', true), '') IS NULL
  );

-- ── announcement_broadcasts ───────────────────────────────────────────────────

CREATE TABLE announcement_broadcasts (
  id              UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID        NOT NULL REFERENCES organizations(id),
  sender_user_id  UUID        NOT NULL REFERENCES users(id),
  title           TEXT        NOT NULL,
  body            TEXT        NOT NULL,
  image_url       TEXT,
  is_sponsored    BOOLEAN     NOT NULL DEFAULT FALSE,
  sponsor_label   TEXT,
  channels        TEXT[]      NOT NULL DEFAULT ARRAY['push','email'],
  scheduled_for   TIMESTAMPTZ,
  sent_at         TIMESTAMPTZ,
  status          TEXT        NOT NULL DEFAULT 'draft',
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_broadcast_status
    CHECK (status IN ('draft','scheduled','sending','sent','canceled'))
);

CREATE INDEX idx_ann_broadcasts_org_status ON announcement_broadcasts(organization_id, status);
CREATE INDEX idx_ann_broadcasts_scheduled  ON announcement_broadcasts(scheduled_for)
  WHERE status = 'scheduled';

ALTER TABLE announcement_broadcasts ENABLE ROW LEVEL SECURITY;
ALTER TABLE announcement_broadcasts FORCE ROW LEVEL SECURITY;

CREATE POLICY ann_broadcast_select ON announcement_broadcasts
  FOR SELECT
  USING (
    organization_id = NULLIF(current_setting('app.current_org_id', true), '')::uuid
  );

-- Open-path INSERT/UPDATE for Inngest jobs (status transitions from send job)
CREATE POLICY ann_broadcast_insert ON announcement_broadcasts
  FOR INSERT
  WITH CHECK (
    organization_id = NULLIF(current_setting('app.current_org_id', true), '')::uuid
    OR current_setting('app.current_org_id', true) = ''
  );

CREATE POLICY ann_broadcast_update ON announcement_broadcasts
  FOR UPDATE
  USING (
    organization_id = NULLIF(current_setting('app.current_org_id', true), '')::uuid
    OR current_setting('app.current_org_id', true) = ''
  );

-- ── announcements ─────────────────────────────────────────────────────────────

CREATE TABLE announcements (
  id              UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  broadcast_id    UUID        NOT NULL REFERENCES announcement_broadcasts(id),
  organization_id UUID        NOT NULL REFERENCES organizations(id),
  property_id     UUID        NOT NULL REFERENCES properties(id),
  building_id     UUID        REFERENCES buildings(id),
  status          TEXT        NOT NULL DEFAULT 'draft',
  sent_at         TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_announcement_status
    CHECK (status IN ('draft','scheduled','sending','sent','canceled'))
);

CREATE INDEX idx_announcements_broadcast_id    ON announcements(broadcast_id);
CREATE INDEX idx_announcements_property_status ON announcements(property_id, status);
CREATE INDEX idx_announcements_org_status      ON announcements(organization_id, status);

ALTER TABLE announcements ENABLE ROW LEVEL SECURITY;
ALTER TABLE announcements FORCE ROW LEVEL SECURITY;

CREATE POLICY announcements_select ON announcements
  FOR SELECT
  USING (
    organization_id = NULLIF(current_setting('app.current_org_id', true), '')::uuid
  );

CREATE POLICY announcements_insert ON announcements
  FOR INSERT
  WITH CHECK (
    organization_id = NULLIF(current_setting('app.current_org_id', true), '')::uuid
    OR current_setting('app.current_org_id', true) = ''
  );

CREATE POLICY announcements_update ON announcements
  FOR UPDATE
  USING (
    organization_id = NULLIF(current_setting('app.current_org_id', true), '')::uuid
    OR current_setting('app.current_org_id', true) = ''
  );

-- ── announcement_unit_targets ─────────────────────────────────────────────────

CREATE TABLE announcement_unit_targets (
  announcement_id UUID NOT NULL REFERENCES announcements(id),
  unit_id         UUID NOT NULL REFERENCES units(id),
  PRIMARY KEY (announcement_id, unit_id)
);

CREATE INDEX idx_aut_unit_id ON announcement_unit_targets(unit_id);

ALTER TABLE announcement_unit_targets ENABLE ROW LEVEL SECURITY;
ALTER TABLE announcement_unit_targets FORCE ROW LEVEL SECURITY;

CREATE POLICY aut_select ON announcement_unit_targets
  FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM announcements a
      WHERE a.id = announcement_id
        AND a.organization_id = NULLIF(current_setting('app.current_org_id', true), '')::uuid
    )
  );

CREATE POLICY aut_insert ON announcement_unit_targets
  FOR INSERT
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM announcements a
      WHERE a.id = announcement_id
        AND (
          a.organization_id = NULLIF(current_setting('app.current_org_id', true), '')::uuid
          OR current_setting('app.current_org_id', true) = ''
        )
    )
  );
