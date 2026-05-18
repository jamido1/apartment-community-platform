-- Feature 1: RLS policies for new tables
-- Run after 0002_feature1_schema.sql

-- ── organizations ────────────────────────────────────────────────────────────
-- Members can read their own org; owners/admins can update.
-- No FORCE RLS — signup and invitation-accept need cross-tenant reads.
ALTER TABLE organizations ENABLE ROW LEVEL SECURITY;

CREATE POLICY org_select ON organizations
  FOR SELECT
  USING (
    id = current_setting('app.current_org_id', true)::uuid
  );

CREATE POLICY org_update ON organizations
  FOR UPDATE
  USING (
    id = current_setting('app.current_org_id', true)::uuid
  );

CREATE POLICY org_insert ON organizations
  FOR INSERT
  WITH CHECK (true); -- controlled by service layer (admin guard)

-- ── users ────────────────────────────────────────────────────────────────────
-- Org-scoped: can see all users who share the same org membership.
-- No FORCE RLS — provisioning path (provisionUser) needs INSERT without context.
ALTER TABLE users ENABLE ROW LEVEL SECURITY;

CREATE POLICY users_select ON users
  FOR SELECT
  USING (
    id IN (
      SELECT user_id FROM organization_memberships
      WHERE organization_id = current_setting('app.current_org_id', true)::uuid
        AND status = 'active'
    )
  );

CREATE POLICY users_insert ON users
  FOR INSERT
  WITH CHECK (true); -- provisioned by auth middleware, no tenant context yet

CREATE POLICY users_update ON users
  FOR UPDATE
  USING (
    id = current_setting('app.current_user_id', true)::uuid
  );

-- ── properties ───────────────────────────────────────────────────────────────
ALTER TABLE properties ENABLE ROW LEVEL SECURITY;
ALTER TABLE properties FORCE ROW LEVEL SECURITY;

CREATE POLICY properties_select ON properties
  FOR SELECT
  USING (organization_id = current_setting('app.current_org_id', true)::uuid);

CREATE POLICY properties_insert ON properties
  FOR INSERT
  WITH CHECK (organization_id = current_setting('app.current_org_id', true)::uuid);

CREATE POLICY properties_update ON properties
  FOR UPDATE
  USING (organization_id = current_setting('app.current_org_id', true)::uuid);

-- ── buildings ────────────────────────────────────────────────────────────────
ALTER TABLE buildings ENABLE ROW LEVEL SECURITY;
ALTER TABLE buildings FORCE ROW LEVEL SECURITY;

CREATE POLICY buildings_select ON buildings
  FOR SELECT
  USING (organization_id = current_setting('app.current_org_id', true)::uuid);

CREATE POLICY buildings_insert ON buildings
  FOR INSERT
  WITH CHECK (organization_id = current_setting('app.current_org_id', true)::uuid);

CREATE POLICY buildings_update ON buildings
  FOR UPDATE
  USING (organization_id = current_setting('app.current_org_id', true)::uuid);

-- ── units ────────────────────────────────────────────────────────────────────
ALTER TABLE units ENABLE ROW LEVEL SECURITY;
ALTER TABLE units FORCE ROW LEVEL SECURITY;

CREATE POLICY units_select ON units
  FOR SELECT
  USING (organization_id = current_setting('app.current_org_id', true)::uuid);

CREATE POLICY units_insert ON units
  FOR INSERT
  WITH CHECK (organization_id = current_setting('app.current_org_id', true)::uuid);

CREATE POLICY units_update ON units
  FOR UPDATE
  USING (organization_id = current_setting('app.current_org_id', true)::uuid);

-- ── property_staff_assignments ───────────────────────────────────────────────
ALTER TABLE property_staff_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE property_staff_assignments FORCE ROW LEVEL SECURITY;

CREATE POLICY psa_select ON property_staff_assignments
  FOR SELECT
  USING (organization_id = current_setting('app.current_org_id', true)::uuid);

CREATE POLICY psa_insert ON property_staff_assignments
  FOR INSERT
  WITH CHECK (organization_id = current_setting('app.current_org_id', true)::uuid);

CREATE POLICY psa_delete ON property_staff_assignments
  FOR DELETE
  USING (organization_id = current_setting('app.current_org_id', true)::uuid);

-- ── invitations ──────────────────────────────────────────────────────────────
-- No FORCE RLS — token-based accept path reads without org context.
ALTER TABLE invitations ENABLE ROW LEVEL SECURITY;

CREATE POLICY invitations_select ON invitations
  FOR SELECT
  USING (
    organization_id = current_setting('app.current_org_id', true)::uuid
    OR
    -- Allow token-accept path: when no org context set, allow read by token (service filters further)
    current_setting('app.current_org_id', true) = ''
  );

CREATE POLICY invitations_insert ON invitations
  FOR INSERT
  WITH CHECK (organization_id = current_setting('app.current_org_id', true)::uuid);

CREATE POLICY invitations_update ON invitations
  FOR UPDATE
  USING (
    organization_id = current_setting('app.current_org_id', true)::uuid
    OR
    current_setting('app.current_org_id', true) = ''
  );

-- ── audit_logs ───────────────────────────────────────────────────────────────
ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_logs FORCE ROW LEVEL SECURITY;

CREATE POLICY audit_select ON audit_logs
  FOR SELECT
  USING (organization_id = current_setting('app.current_org_id', true)::uuid);

-- Append-only: INSERT is allowed within tenant context; no UPDATE or DELETE ever.
CREATE POLICY audit_insert ON audit_logs
  FOR INSERT
  WITH CHECK (organization_id = current_setting('app.current_org_id', true)::uuid);
