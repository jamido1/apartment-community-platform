-- RLS fixes: two categories
--
-- 1. NULLIF guard on every policy that casts current_setting(...) directly to ::uuid.
--    When app.current_org_id / app.current_user_id is set to '' (empty string — used by
--    withResidentContext and the token-accept open path), a bare ''::uuid throws:
--      ERROR: invalid input syntax for type uuid: ""
--    NULLIF(value, '') converts '' → NULL before the cast, which evaluates safely to NULL,
--    making the condition false rather than raising an error.
--
-- 2. users SELECT policy replaced with USING (true).
--    The original policy required the user to already be a member of an org to be visible,
--    which broke AuthMiddleware (chicken-and-egg: need to find the user to establish context,
--    but need context to find the user). The developer comment in auth.middleware.ts
--    explicitly states "The users table has no org-scoped RLS"; this migration corrects the
--    policy to match that intent. User data (name, email) is not sensitive within the platform.

-- ── organizations ─────────────────────────────────────────────────────────────

DROP POLICY IF EXISTS org_select ON organizations;
DROP POLICY IF EXISTS org_update ON organizations;

CREATE POLICY org_select ON organizations
  FOR SELECT
  USING (id = NULLIF(current_setting('app.current_org_id', true), '')::uuid);

CREATE POLICY org_update ON organizations
  FOR UPDATE
  USING (id = NULLIF(current_setting('app.current_org_id', true), '')::uuid);

-- ── users ─────────────────────────────────────────────────────────────────────
-- Replace the overly restrictive org-membership policy with USING (true).
-- Auth middleware and BearerAuthGuard query by clerk_id without any tenant context.

DROP POLICY IF EXISTS users_select ON users;

CREATE POLICY users_select ON users
  FOR SELECT
  USING (true);

-- ── properties ────────────────────────────────────────────────────────────────

DROP POLICY IF EXISTS properties_select ON properties;
DROP POLICY IF EXISTS properties_insert ON properties;
DROP POLICY IF EXISTS properties_update ON properties;

CREATE POLICY properties_select ON properties
  FOR SELECT
  USING (organization_id = NULLIF(current_setting('app.current_org_id', true), '')::uuid);

CREATE POLICY properties_insert ON properties
  FOR INSERT
  WITH CHECK (organization_id = NULLIF(current_setting('app.current_org_id', true), '')::uuid);

CREATE POLICY properties_update ON properties
  FOR UPDATE
  USING (organization_id = NULLIF(current_setting('app.current_org_id', true), '')::uuid);

-- ── buildings ─────────────────────────────────────────────────────────────────

DROP POLICY IF EXISTS buildings_select ON buildings;
DROP POLICY IF EXISTS buildings_insert ON buildings;
DROP POLICY IF EXISTS buildings_update ON buildings;

CREATE POLICY buildings_select ON buildings
  FOR SELECT
  USING (organization_id = NULLIF(current_setting('app.current_org_id', true), '')::uuid);

CREATE POLICY buildings_insert ON buildings
  FOR INSERT
  WITH CHECK (organization_id = NULLIF(current_setting('app.current_org_id', true), '')::uuid);

CREATE POLICY buildings_update ON buildings
  FOR UPDATE
  USING (organization_id = NULLIF(current_setting('app.current_org_id', true), '')::uuid);

-- ── units ─────────────────────────────────────────────────────────────────────

DROP POLICY IF EXISTS units_select ON units;
DROP POLICY IF EXISTS units_insert ON units;
DROP POLICY IF EXISTS units_update ON units;

CREATE POLICY units_select ON units
  FOR SELECT
  USING (organization_id = NULLIF(current_setting('app.current_org_id', true), '')::uuid);

CREATE POLICY units_insert ON units
  FOR INSERT
  WITH CHECK (organization_id = NULLIF(current_setting('app.current_org_id', true), '')::uuid);

CREATE POLICY units_update ON units
  FOR UPDATE
  USING (organization_id = NULLIF(current_setting('app.current_org_id', true), '')::uuid);

-- ── property_staff_assignments ────────────────────────────────────────────────

DROP POLICY IF EXISTS psa_select ON property_staff_assignments;
DROP POLICY IF EXISTS psa_insert ON property_staff_assignments;
DROP POLICY IF EXISTS psa_delete ON property_staff_assignments;

CREATE POLICY psa_select ON property_staff_assignments
  FOR SELECT
  USING (organization_id = NULLIF(current_setting('app.current_org_id', true), '')::uuid);

CREATE POLICY psa_insert ON property_staff_assignments
  FOR INSERT
  WITH CHECK (organization_id = NULLIF(current_setting('app.current_org_id', true), '')::uuid);

CREATE POLICY psa_delete ON property_staff_assignments
  FOR DELETE
  USING (organization_id = NULLIF(current_setting('app.current_org_id', true), '')::uuid);

-- ── invitations ───────────────────────────────────────────────────────────────
-- Open-path: repositories that serve unauthenticated token lookups must first do:
--   SELECT set_config('app.current_org_id', '', true)
-- so that `current_setting(...) = ''` is true, enabling the open path.
-- NULL (unset) does NOT trigger the open path — '' must be explicitly set.

DROP POLICY IF EXISTS invitations_select ON invitations;
DROP POLICY IF EXISTS invitations_insert ON invitations;
DROP POLICY IF EXISTS invitations_update ON invitations;

CREATE POLICY invitations_select ON invitations
  FOR SELECT
  USING (
    NULLIF(current_setting('app.current_org_id', true), '')::uuid = organization_id
    OR
    current_setting('app.current_org_id', true) = ''
  );

CREATE POLICY invitations_insert ON invitations
  FOR INSERT
  WITH CHECK (organization_id = NULLIF(current_setting('app.current_org_id', true), '')::uuid);

CREATE POLICY invitations_update ON invitations
  FOR UPDATE
  USING (
    NULLIF(current_setting('app.current_org_id', true), '')::uuid = organization_id
    OR
    current_setting('app.current_org_id', true) = ''
  );

-- ── audit_logs ────────────────────────────────────────────────────────────────

DROP POLICY IF EXISTS audit_select ON audit_logs;
DROP POLICY IF EXISTS audit_insert ON audit_logs;

CREATE POLICY audit_select ON audit_logs
  FOR SELECT
  USING (organization_id = NULLIF(current_setting('app.current_org_id', true), '')::uuid);

CREATE POLICY audit_insert ON audit_logs
  FOR INSERT
  WITH CHECK (organization_id = NULLIF(current_setting('app.current_org_id', true), '')::uuid);

-- ── resident_invitations ──────────────────────────────────────────────────────

DROP POLICY IF EXISTS ri_select ON resident_invitations;
DROP POLICY IF EXISTS ri_insert ON resident_invitations;
DROP POLICY IF EXISTS ri_update ON resident_invitations;

CREATE POLICY ri_select ON resident_invitations
  FOR SELECT
  USING (
    NULLIF(current_setting('app.current_org_id', true), '')::uuid = organization_id
    OR
    current_setting('app.current_org_id', true) = ''
  );

CREATE POLICY ri_insert ON resident_invitations
  FOR INSERT
  WITH CHECK (organization_id = NULLIF(current_setting('app.current_org_id', true), '')::uuid);

CREATE POLICY ri_update ON resident_invitations
  FOR UPDATE
  USING (
    NULLIF(current_setting('app.current_org_id', true), '')::uuid = organization_id
    OR
    current_setting('app.current_org_id', true) = ''
  );

-- ── resident_memberships ──────────────────────────────────────────────────────
-- Dual-path: PM (org context) OR resident (user context).
-- Both casts are guarded with NULLIF so withResidentContext (org='') works safely.

DROP POLICY IF EXISTS rm_select ON resident_memberships;
DROP POLICY IF EXISTS rm_insert ON resident_memberships;
DROP POLICY IF EXISTS rm_update ON resident_memberships;

CREATE POLICY rm_select ON resident_memberships
  FOR SELECT
  USING (
    NULLIF(current_setting('app.current_org_id', true), '')::uuid = organization_id
    OR
    NULLIF(current_setting('app.current_user_id', true), '')::uuid = user_id
  );

CREATE POLICY rm_insert ON resident_memberships
  FOR INSERT
  WITH CHECK (
    organization_id = NULLIF(current_setting('app.current_org_id', true), '')::uuid
    OR
    current_setting('app.current_org_id', true) = ''
  );

CREATE POLICY rm_update ON resident_memberships
  FOR UPDATE
  USING (
    NULLIF(current_setting('app.current_org_id', true), '')::uuid = organization_id
    OR
    NULLIF(current_setting('app.current_user_id', true), '')::uuid = user_id
  );

-- ── user_profiles ─────────────────────────────────────────────────────────────

DROP POLICY IF EXISTS up_select ON user_profiles;
DROP POLICY IF EXISTS up_insert ON user_profiles;
DROP POLICY IF EXISTS up_update ON user_profiles;

CREATE POLICY up_select ON user_profiles
  FOR SELECT
  USING (user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid);

CREATE POLICY up_insert ON user_profiles
  FOR INSERT
  WITH CHECK (user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid);

CREATE POLICY up_update ON user_profiles
  FOR UPDATE
  USING (user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid);

-- ── notification_preferences ──────────────────────────────────────────────────

DROP POLICY IF EXISTS np_select ON notification_preferences;
DROP POLICY IF EXISTS np_insert ON notification_preferences;
DROP POLICY IF EXISTS np_update ON notification_preferences;

CREATE POLICY np_select ON notification_preferences
  FOR SELECT
  USING (user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid);

CREATE POLICY np_insert ON notification_preferences
  FOR INSERT
  WITH CHECK (user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid);

CREATE POLICY np_update ON notification_preferences
  FOR UPDATE
  USING (user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid);
