-- Migration 0013: Add system-context RLS policies on listings for Inngest background jobs.
--
-- The expire-listings cron runs outside any HTTP request context (no user_id, no org_id).
-- Without these policies, FORCE ROW LEVEL SECURITY on the listings table causes every
-- UPDATE and SELECT in the expire job to match 0 rows.  Setting current_user_id='system'
-- in withSystemContext() satisfies these policies without exposing a real org or user id.

CREATE POLICY listing_select_system ON listings
  FOR SELECT
  USING (current_setting('app.current_user_id', true) = 'system');

CREATE POLICY listing_update_system ON listings
  FOR UPDATE
  USING (current_setting('app.current_user_id', true) = 'system');
