// Task 7: listing dealers under forced RLS through two vetted SECURITY DEFINER functions owned by
// the NOLOGIN BYPASSRLS role dms_lister. The app may only call dealers_for_user.
import { newId } from "@dms/core";
import { sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { checkCatalog, DbError, dealersForUser, memberships, toDbError } from "../src";
import { appDb, asOwner, ownerDb } from "./helpers/db";
import { seedDealer, seedUser } from "./helpers/seed";

const rows = <T>(r: { rows: unknown[] }) => r.rows as T[];

describe("dealer listing", () => {
  it("app cannot list all dealers", async () => {
    const e = await appDb
      .execute(sql`select app.list_dealer_ids()`)
      .then(() => new Error("expected a rejection"))
      .catch((x: unknown) => toDbError(x));
    expect(e).toBeInstanceOf(DbError);
    expect((e as DbError).sqlState).toBe("42501");
  });

  it("dealers_for_user returns only that user's active memberships", async () => {
    const A = await seedDealer();
    const B = await seedDealer();
    const C = await seedDealer();
    const { userId, membershipId } = await seedUser(A, "owner");
    await asOwner(B, (tx) =>
      tx.insert(memberships).values({
        dealerId: B,
        id: newId(),
        userId,
        role: "sales",
        disabledAt: new Date("2026-01-01T00:00:00Z"),
      }),
    );
    await seedUser(C, "owner"); // someone else's dealer
    expect(await dealersForUser(userId)).toEqual([{ dealerId: A, membershipId, role: "owner" }]);
  });

  it("lister functions return no row data", async () => {
    const r = rows<{ name: string; result: string }>(
      await ownerDb.execute(sql`
        select p.proname as name, pg_get_function_result(p.oid) as result
        from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'app' and p.proname in ('list_dealer_ids', 'dealers_for_user')
        order by 1`),
    );
    // The schema prefix depends on the session's search_path, so compare without it.
    expect(r.map((x) => ({ ...x, result: x.result.replaceAll("app.", "") }))).toEqual([
      {
        name: "dealers_for_user",
        result: "TABLE(dealer_id uuid, membership_id uuid, role membership_role)",
      },
      { name: "list_dealer_ids", result: "SETOF uuid" },
    ]);
  });

  it("public cannot execute lister functions", async () => {
    const r = rows<{ list: boolean; forUser: boolean; appList: boolean; appForUser: boolean }>(
      await ownerDb.execute(sql`
        select
          has_function_privilege('public', 'app.list_dealer_ids()', 'EXECUTE') as "list",
          has_function_privilege('public', 'app.dealers_for_user(uuid)', 'EXECUTE') as "forUser",
          has_function_privilege('dms_app', 'app.list_dealer_ids()', 'EXECUTE') as "appList",
          has_function_privilege('dms_app', 'app.dealers_for_user(uuid)', 'EXECUTE') as "appForUser"`),
    );
    expect(r[0]).toEqual({ list: false, forUser: false, appList: false, appForUser: true });
  });

  it("dms_lister cannot log in and its only member is dms_owner without INHERIT", async () => {
    const role = rows<{ rolcanlogin: boolean; rolbypassrls: boolean }>(
      await ownerDb.execute(
        sql`select rolcanlogin, rolbypassrls from pg_roles where rolname = 'dms_lister'`,
      ),
    );
    expect(role).toEqual([{ rolcanlogin: false, rolbypassrls: true }]);
    const members = rows<{ member: string; inherit: boolean; set: boolean }>(
      await ownerDb.execute(sql`
        select m.rolname as member, bool_or(a.inherit_option) as inherit,
          bool_and(a.set_option) as set
        from pg_auth_members a
        join pg_roles r on r.oid = a.roleid
        join pg_roles m on m.oid = a.member
        where r.rolname = 'dms_lister'
        group by m.rolname`),
    );
    expect(members).toEqual([{ member: "dms_owner", inherit: false, set: true }]);
  });

  // Each self-test runs in ONE owner transaction (one connection) and rolls back, so no pooled
  // connection is ever left running as dms_lister and no real function stays modified.
  const rolledBack = async (fn: (tx: typeof ownerDb) => Promise<void>) => {
    const ROLLBACK = new Error("rollback");
    await ownerDb
      .transaction(async (tx) => {
        await fn(tx as unknown as typeof ownerDb);
        throw ROLLBACK;
      })
      .catch((e: unknown) => {
        if (e !== ROLLBACK) throw e;
      });
  };

  it("catalog rejects a definer function without pinned search_path", async () => {
    expect((await checkCatalog(appDb)).definerProblems).toEqual([]);
    await rolledBack(async (tx) => {
      await tx.execute(sql`set local role dms_lister`);
      await tx.execute(sql`alter function app.list_dealer_ids() reset search_path`);
      await tx.execute(sql`reset role`);
      expect((await checkCatalog(tx)).definerProblems).toContain(
        "list_dealer_ids(): search_path is not pinned to app, pg_temp",
      );
    });
  });

  it("catalog rejects an overload and an extra EXECUTE grant", async () => {
    await rolledBack(async (tx) => {
      await tx.execute(
        sql.raw(`create function app.dealers_for_user(p text) returns int
        language sql security definer set search_path = app, pg_temp as 'select 1'`),
      );
      // Only the owner (dms_lister) can grant on it; dms_owner no longer can.
      await tx.execute(sql`set local role dms_lister`);
      await tx.execute(sql`grant execute on function app.list_dealer_ids() to dms_app`);
      await tx.execute(sql`reset role`);
      const report = await checkCatalog(tx);
      expect(report.definerProblems).toContain(
        "list_dealer_ids(): executable by dms_app (allowed: none)",
      );
      expect(report.roleProblems).toContain("SECURITY DEFINER app.dealers_for_user(text)");
    });
  });

  it("catalog flags column-level reads granted to dms_lister", async () => {
    await rolledBack(async (tx) => {
      await tx.execute(sql`grant select (wrapped_key) on app.data_keys to dms_lister`);
      expect((await checkCatalog(tx)).definerProblems).toContain(
        "dms_lister: has app.data_keys:SELECT (column-level)",
      );
    });
  });

  it("dealersForUser rejects a non-uuid", async () => {
    await expect(dealersForUser("' or 1=1 --")).rejects.toThrow();
  });
});
