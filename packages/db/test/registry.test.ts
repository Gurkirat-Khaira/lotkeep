import { integer, pgTable, uuid } from "drizzle-orm/pg-core";
import { expect, it } from "vitest";
import { app, registerLocationTable, registerTenantTable, tenantRlsSql } from "../src";

it("tenantRlsSql emits explicit grants and rejects unknown privileges", () => {
  const s = tenantRlsSql("widgets", "dealer_id", {
    grants: { dms_app: ["SELECT", "INSERT"] },
  });
  expect(s).toContain('GRANT SELECT, INSERT ON "app"."widgets" TO dms_app;');
  expect(() =>
    tenantRlsSql("widgets", "dealer_id", {
      grants: { dms_worker: ["SELECT"] } as unknown as { dms_app: ["SELECT"] },
    }),
  ).toThrow(/unknown role/);
  expect(() =>
    tenantRlsSql("widgets", "dealer_id", { grants: { dms_app: ["TRUNCATE" as "SELECT"] } }),
  ).toThrow();
  expect(() => tenantRlsSql("widgets", "dealer_id", { grants: { dms_app: [] } })).toThrow();
});

it("registry refuses tables that break the tenant rules", () => {
  const noDealer = app.table("zz_no_dealer", { id: uuid("id") });
  const publicTable = pgTable("zz_public", { dealerId: uuid("dealer_id") });
  const withLocation = app.table("zz_with_location", {
    dealerId: uuid("dealer_id"),
    locationId: uuid("location_id"),
  });
  const noLocation = app.table("zz_no_location", { dealerId: uuid("dealer_id"), n: integer("n") });
  const sample = () => ({});
  const opts = { app: ["SELECT"] as const };
  expect(() => registerTenantTable(noDealer, sample, opts)).toThrow(/dealer_id/);
  expect(() => registerTenantTable(publicTable, sample, opts)).toThrow(/schema app/);
  expect(() => registerTenantTable(withLocation, sample, opts)).toThrow(/registerLocationTable/);
  expect(() => registerLocationTable(noLocation, sample, opts)).toThrow(/location_id/);
});
