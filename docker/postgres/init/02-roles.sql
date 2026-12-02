-- Idempotent role setup that needs the Postgres superuser. It runs once at first init (from
-- /docker-entrypoint-initdb.d, after 01-roles.sql) and again on every `pnpm dev:up`
-- (scripts/db-bootstrap.sh), so existing volumes pick up new roles without a reset.
-- Plan 1 Tasks 11 and 17 add their login roles here.
\set ON_ERROR_STOP on
SET client_min_messages = warning;

-- dms_lister (Task 7): owns only app.list_dealer_ids() and app.dealers_for_user(uuid), so
-- those two vetted SECURITY DEFINER functions can see every dealer under FORCE RLS. Nobody can log
-- in as it. dms_owner may SET ROLE to it (needed to hand it function ownership in migrations) but
-- never inherits it, so no ordinary session ever has BYPASSRLS.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dms_lister') THEN
    CREATE ROLE dms_lister NOLOGIN NOINHERIT BYPASSRLS;
  END IF;
END $$;
ALTER ROLE dms_lister NOLOGIN NOINHERIT BYPASSRLS NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION
  PASSWORD NULL;
GRANT dms_lister TO dms_owner WITH INHERIT FALSE, SET TRUE;
