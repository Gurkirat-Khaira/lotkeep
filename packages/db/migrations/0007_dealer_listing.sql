-- Dealer listing under FORCE RLS (Plan 1 Task 7). Two SECURITY DEFINER functions owned by the
-- NOLOGIN BYPASSRLS role dms_lister (created by docker/postgres/init/02-roles.sql) return ids and
-- roles only. dealers_for_user may be called by dms_app; list_dealer_ids is for dms_worker
-- (granted in Task 17). Recreate both if `memberships` or `membership_role` changes.
GRANT USAGE ON SCHEMA "app" TO dms_lister;
--> statement-breakpoint
GRANT SELECT ON "app"."dealers", "app"."memberships" TO dms_lister;
--> statement-breakpoint
CREATE FUNCTION "app"."list_dealer_ids"() RETURNS SETOF uuid
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, pg_temp
  AS $$ SELECT d.id FROM app.dealers d ORDER BY d.id $$;
--> statement-breakpoint
-- It accepts any user id: the API calls it only with a verified session's user id. A session
-- setting would be just as forgeable by code that can already run SQL as dms_app.
CREATE FUNCTION "app"."dealers_for_user"(p_user uuid)
  RETURNS TABLE(dealer_id uuid, membership_id uuid, role app.membership_role)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, pg_temp
  AS $$
    SELECT m.dealer_id, m.id, m.role
    FROM app.memberships m
    WHERE m.user_id = p_user AND m.disabled_at IS NULL
    ORDER BY m.dealer_id
  $$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION "app"."list_dealer_ids"() FROM PUBLIC;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION "app"."dealers_for_user"(uuid) FROM PUBLIC;
--> statement-breakpoint
-- Grant before the ownership change (afterwards dms_owner may no longer grant); the ACL carries over.
GRANT EXECUTE ON FUNCTION "app"."dealers_for_user"(uuid) TO dms_app;
--> statement-breakpoint
-- The new owner needs CREATE on the schema while ownership changes; ownership persists after.
GRANT CREATE ON SCHEMA "app" TO dms_lister;
--> statement-breakpoint
ALTER FUNCTION "app"."list_dealer_ids"() OWNER TO dms_lister;
--> statement-breakpoint
ALTER FUNCTION "app"."dealers_for_user"(uuid) OWNER TO dms_lister;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA "app" FROM dms_lister;
