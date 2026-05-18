-- Grant all necessary privileges to the app_user role.
--
-- app_user is the restricted role used by the running application.
-- It is subject to Row-Level Security on every tenanted table.
-- The migrator role owns the tables (and has BYPASSRLS); app_user needs
-- explicit GRANT to perform DML.
--
-- ALTER DEFAULT PRIVILEGES ensures tables created by future migrations
-- are automatically accessible to app_user without additional manual grants.

GRANT USAGE ON SCHEMA public TO app_user;

GRANT SELECT, INSERT, UPDATE, DELETE
  ON ALL TABLES IN SCHEMA public
  TO app_user;

GRANT USAGE, SELECT
  ON ALL SEQUENCES IN SCHEMA public
  TO app_user;

ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO app_user;

ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO app_user;
