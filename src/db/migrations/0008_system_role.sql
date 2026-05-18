-- ─────────────────────────────────────────────────────────────────────────────
-- 0008_system_role.sql
-- Add system_role to users for differentiating platform staff access levels.
-- Only meaningful when is_system_owner = true.
-- Existing system owners are promoted to 'super_admin'.
-- ─────────────────────────────────────────────────────────────────────────────

ALTER TABLE users
  ADD COLUMN system_role TEXT
    CHECK (system_role IN ('super_admin', 'support', 'billing', 'read_only'));

UPDATE users SET system_role = 'super_admin' WHERE is_system_owner = true;
