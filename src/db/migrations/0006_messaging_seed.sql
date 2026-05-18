-- ─────────────────────────────────────────────────────────────────────────────
-- 0006_messaging_seed.sql
-- Seed the system bot user required as a FK target for auto-reply messages.
-- This user never authenticates — it exists only so INSERT into messages
-- with sender_user_id = '00000000-0000-0000-0000-000000000001' succeeds.
-- ─────────────────────────────────────────────────────────────────────────────

INSERT INTO users (id, clerk_id, email, name, is_system_owner)
VALUES (
  '00000000-0000-0000-0000-000000000001',
  'system_bot',
  'bot@system.internal',
  'System Bot',
  false
) ON CONFLICT (id) DO NOTHING;
