-- M7: Database roles for audit immutability and least-privilege access.
--
-- The runtime API and worker connect as `taskflow_app`, which may read and
-- write every table but may NOT UPDATE or DELETE rows in `activity_logs`.
-- Audit logs are therefore append-only at the database layer, not just at the
-- application layer (there are no activity-log create/update/delete endpoints).
--
-- Migrations run as `taskflow_migrator`, the owner role with full privileges.
-- An operator must:
--   1. Create these roles (this migration) in the target database.
--   2. Set a password on `taskflow_app` and point `DATABASE_URL` at it for the
--      API/worker runtime.
--   3. Run migrations as `taskflow_migrator`.
--
-- Re-applying is safe: role creation is guarded, grants are idempotent.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'taskflow_migrator') THEN
    CREATE ROLE taskflow_migrator LOGIN;
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'taskflow_app') THEN
    CREATE ROLE taskflow_app LOGIN;
  END IF;
END $$;

GRANT USAGE ON SCHEMA public TO taskflow_app, taskflow_migrator;

-- The app role may read and write all tables.
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO taskflow_app;
GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO taskflow_app;

-- Activity logs are append-only: revoke UPDATE and DELETE from the app role.
REVOKE UPDATE, DELETE ON "activity_logs" FROM taskflow_app;

-- The migrator role owns everything required to run migrations.
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO taskflow_migrator;
GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO taskflow_migrator;
GRANT ALL PRIVILEGES ON SCHEMA public TO taskflow_migrator;
