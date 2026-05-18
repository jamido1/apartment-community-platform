-- ─────────────────────────────────────────────────────────────────────────────
-- 0007_fix_rls_org_cast.sql
-- Fix latent UUID cast error in conv_insert and cp_insert RLS policies.
--
-- The original policies used:
--   organization_id = (current_setting('app.current_org_id', true))::uuid
--   OR current_setting('app.current_org_id', true) = ''
--
-- When app.current_org_id = '', the left-side cast (''::uuid) raises
-- "invalid input syntax for type uuid" before the OR can short-circuit.
--
-- Fix: NULLIF converts '' to NULL before casting. NULL::uuid is valid (NULL),
-- and the IS NULL check handles the resident/no-org-context path cleanly.
-- ─────────────────────────────────────────────────────────────────────────────

-- conversations
DROP POLICY conv_insert ON conversations;
CREATE POLICY conv_insert ON conversations FOR INSERT WITH CHECK (
  NULLIF(current_setting('app.current_org_id', true), '') IS NULL
  OR organization_id = (NULLIF(current_setting('app.current_org_id', true), ''))::uuid
);

-- conversation_participants
DROP POLICY cp_insert ON conversation_participants;
CREATE POLICY cp_insert ON conversation_participants FOR INSERT WITH CHECK (
  NULLIF(current_setting('app.current_org_id', true), '') IS NULL
  OR organization_id = (NULLIF(current_setting('app.current_org_id', true), ''))::uuid
);
