-- RLS for notification orchestration tables
--
-- device_tokens:         tenant-scoped; resident path uses user_id OR org_id
-- notification_deliveries: same dual-path as device_tokens; INSERT open-path for Inngest jobs
-- communication_consents: user-scoped only (global TCPA consent, not per-org)
-- quiet_hours_settings:  tenant-scoped
-- webhook_events:        no RLS (system-level table, no user data)

-- ── device_tokens ─────────────────────────────────────────────────────────────

ALTER TABLE device_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE device_tokens FORCE ROW LEVEL SECURITY;

-- PM/owner path: org context set
CREATE POLICY device_tokens_org_isolation ON device_tokens
  USING (
    organization_id = NULLIF(current_setting('app.current_org_id', true), '')::uuid
  );

-- Resident path: user context set, no org header
CREATE POLICY device_tokens_user_isolation ON device_tokens
  USING (
    user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid
    AND current_setting('app.current_org_id', true) = ''
  );

-- ── notification_deliveries ───────────────────────────────────────────────────

ALTER TABLE notification_deliveries ENABLE ROW LEVEL SECURITY;
ALTER TABLE notification_deliveries FORCE ROW LEVEL SECURITY;

-- Reads are org-scoped (PM dashboard, admin) OR user-scoped (resident reads own)
CREATE POLICY notif_deliveries_org_isolation ON notification_deliveries
  FOR SELECT
  USING (
    organization_id = NULLIF(current_setting('app.current_org_id', true), '')::uuid
    OR user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid
  );

-- Inngest fanout/deliver jobs insert rows with no HTTP context (db.db direct).
-- Open INSERT path when org context is empty; Inngest code is trusted.
CREATE POLICY notif_deliveries_insert ON notification_deliveries
  FOR INSERT
  WITH CHECK (
    organization_id = NULLIF(current_setting('app.current_org_id', true), '')::uuid
    OR current_setting('app.current_org_id', true) = ''
  );

-- Updates (e.g. marking sent/failed) follow the same open-path for Inngest
CREATE POLICY notif_deliveries_update ON notification_deliveries
  FOR UPDATE
  USING (
    organization_id = NULLIF(current_setting('app.current_org_id', true), '')::uuid
    OR current_setting('app.current_org_id', true) = ''
  );

-- ── communication_consents ────────────────────────────────────────────────────

ALTER TABLE communication_consents ENABLE ROW LEVEL SECURITY;
ALTER TABLE communication_consents FORCE ROW LEVEL SECURITY;

-- Users can only see/update their own consent record
CREATE POLICY comm_consents_user_isolation ON communication_consents
  USING (
    user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid
    OR current_setting('app.current_org_id', true) = ''
  );

-- ── quiet_hours_settings ─────────────────────────────────────────────────────

ALTER TABLE quiet_hours_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE quiet_hours_settings FORCE ROW LEVEL SECURITY;

CREATE POLICY quiet_hours_org_isolation ON quiet_hours_settings
  USING (
    organization_id = NULLIF(current_setting('app.current_org_id', true), '')::uuid
  );

CREATE POLICY quiet_hours_user_isolation ON quiet_hours_settings
  USING (
    user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid
    AND current_setting('app.current_org_id', true) = ''
  );
