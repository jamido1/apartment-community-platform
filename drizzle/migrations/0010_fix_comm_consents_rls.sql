-- Fix communication_consents RLS: the combined USING policy was too broad.
-- The open-path (org_id = '') is needed for Inngest INSERT/UPDATE but must
-- NOT apply to SELECT — otherwise residents with org_id='' see all consent rows.

DROP POLICY IF EXISTS comm_consents_user_isolation ON communication_consents;

-- SELECT: user can only see their own consent record
CREATE POLICY comm_consents_select ON communication_consents
  FOR SELECT
  USING (
    user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid
  );

-- INSERT: open-path for Inngest STOP/START processing (no HTTP context → org_id = '')
CREATE POLICY comm_consents_insert ON communication_consents
  FOR INSERT
  WITH CHECK (
    user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid
    OR current_setting('app.current_org_id', true) = ''
  );

-- UPDATE: same open-path for Inngest opt-in/opt-out writes
CREATE POLICY comm_consents_update ON communication_consents
  FOR UPDATE
  USING (
    user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid
    OR current_setting('app.current_org_id', true) = ''
  );
