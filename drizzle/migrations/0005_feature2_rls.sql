-- Feature 2: RLS policies for resident tables
-- Run after 0004_feature2_schema.sql

-- ── resident_invitations ──────────────────────────────────────────────────────
-- No FORCE RLS — token-accept path reads without org context.
ALTER TABLE resident_invitations ENABLE ROW LEVEL SECURITY;

CREATE POLICY ri_select ON resident_invitations
  FOR SELECT
  USING (
    organization_id = current_setting('app.current_org_id', true)::uuid
    OR
    -- Token-accept path: no org context yet; service filters by token.
    current_setting('app.current_org_id', true) = ''
  );

CREATE POLICY ri_insert ON resident_invitations
  FOR INSERT
  WITH CHECK (organization_id = current_setting('app.current_org_id', true)::uuid);

CREATE POLICY ri_update ON resident_invitations
  FOR UPDATE
  USING (
    organization_id = current_setting('app.current_org_id', true)::uuid
    OR
    current_setting('app.current_org_id', true) = ''
  );

-- ── resident_memberships ──────────────────────────────────────────────────────
-- FORCE RLS — dual policy: org context (PM path) OR user context (resident path).
ALTER TABLE resident_memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE resident_memberships FORCE ROW LEVEL SECURITY;

CREATE POLICY rm_select ON resident_memberships
  FOR SELECT
  USING (
    organization_id = current_setting('app.current_org_id', true)::uuid
    OR
    user_id = current_setting('app.current_user_id', true)::uuid
  );

CREATE POLICY rm_insert ON resident_memberships
  FOR INSERT
  WITH CHECK (
    organization_id = current_setting('app.current_org_id', true)::uuid
    OR
    -- Accept-invite path runs without org context but with user context.
    current_setting('app.current_org_id', true) = ''
  );

CREATE POLICY rm_update ON resident_memberships
  FOR UPDATE
  USING (
    organization_id = current_setting('app.current_org_id', true)::uuid
    OR
    user_id = current_setting('app.current_user_id', true)::uuid
  );

-- ── user_profiles ─────────────────────────────────────────────────────────────
-- No FORCE RLS — cross-org by design (a user has one profile regardless of orgs).
ALTER TABLE user_profiles ENABLE ROW LEVEL SECURITY;

CREATE POLICY up_select ON user_profiles
  FOR SELECT
  USING (user_id = current_setting('app.current_user_id', true)::uuid);

CREATE POLICY up_insert ON user_profiles
  FOR INSERT
  WITH CHECK (user_id = current_setting('app.current_user_id', true)::uuid);

CREATE POLICY up_update ON user_profiles
  FOR UPDATE
  USING (user_id = current_setting('app.current_user_id', true)::uuid);

-- ── notification_preferences ──────────────────────────────────────────────────
-- FORCE RLS — residents can only see and edit their own preferences.
ALTER TABLE notification_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE notification_preferences FORCE ROW LEVEL SECURITY;

CREATE POLICY np_select ON notification_preferences
  FOR SELECT
  USING (user_id = current_setting('app.current_user_id', true)::uuid);

CREATE POLICY np_insert ON notification_preferences
  FOR INSERT
  WITH CHECK (user_id = current_setting('app.current_user_id', true)::uuid);

CREATE POLICY np_update ON notification_preferences
  FOR UPDATE
  USING (user_id = current_setting('app.current_user_id', true)::uuid);
