-- RLS foundation for organization_memberships
--
-- Tenant context is injected per-transaction by DatabaseService.withTenantContext():
--   SELECT set_config('app.current_user_id', $userId, true),
--          set_config('app.current_org_id',   $orgId,  true)
--
-- The third argument `true` means SET LOCAL — the setting is only visible within
-- the current transaction and resets automatically on commit/rollback.
--
-- When no context is set, current_setting(..., true) returns '' (missing_ok=true).
-- An empty string never equals a UUID, so every policy condition is false by default —
-- the secure no-context behaviour is "deny all".
--
-- FORCE ROW LEVEL SECURITY makes RLS apply even to the table owner role.
-- This is the correct production setting. If your DATABASE_URL connects as the owner
-- and you see permission errors during seeding/testing, use a BYPASSRLS role for
-- migration/seeding work (see ARCHITECTURE.md for role setup instructions).

ALTER TABLE organization_memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE organization_memberships FORCE ROW LEVEL SECURITY;

-- ── SELECT / UPDATE / DELETE ────────────────────────────────────────────────
-- Callers may only see memberships that belong to their active organization.

CREATE POLICY "memberships_own_org_read" ON organization_memberships
  AS PERMISSIVE FOR SELECT
  USING (
    current_setting('app.current_org_id', true) <> ''
    AND organization_id::text = current_setting('app.current_org_id', true)
  );

CREATE POLICY "memberships_own_org_update" ON organization_memberships
  AS PERMISSIVE FOR UPDATE
  USING (
    current_setting('app.current_org_id', true) <> ''
    AND organization_id::text = current_setting('app.current_org_id', true)
  )
  WITH CHECK (
    current_setting('app.current_org_id', true) <> ''
    AND organization_id::text = current_setting('app.current_org_id', true)
  );

CREATE POLICY "memberships_own_org_delete" ON organization_memberships
  AS PERMISSIVE FOR DELETE
  USING (
    current_setting('app.current_org_id', true) <> ''
    AND organization_id::text = current_setting('app.current_org_id', true)
  );

-- ── INSERT — stub policy ────────────────────────────────────────────────────
-- Allows INSERT when the new row's organization_id matches the active org context.
-- Role-level enforcement (owner/admin only) will be added in Feature 1 once the
-- full auth model is in place.

CREATE POLICY "memberships_own_org_insert" ON organization_memberships
  AS PERMISSIVE FOR INSERT
  WITH CHECK (
    current_setting('app.current_org_id', true) <> ''
    AND organization_id::text = current_setting('app.current_org_id', true)
  );
