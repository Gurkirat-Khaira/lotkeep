-- Least privilege by default (Task 6.1). dms_app no longer gets rights on new tables
-- automatically: each migration grants exactly what its table declares (tenantRlsSql grants),
-- and checkCatalog compares the actual privileges with that declaration. Existing explicit grants
-- on current tables are unchanged.
ALTER DEFAULT PRIVILEGES FOR ROLE dms_owner IN SCHEMA "app" REVOKE SELECT, INSERT, UPDATE, DELETE ON TABLES FROM dms_app;
--> statement-breakpoint
ALTER DEFAULT PRIVILEGES FOR ROLE dms_owner IN SCHEMA "app" REVOKE USAGE, SELECT ON SEQUENCES FROM dms_app;
