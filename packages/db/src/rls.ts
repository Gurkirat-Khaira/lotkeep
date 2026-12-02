// SQL that turns on dealer isolation for one table. Append its output to the generated migration.

const IDENT = /^[a-z_][a-z0-9_]{0,62}$/;

/** The one and only tenant predicate (CLAUDE.md). An unset or '' setting matches no rows. */
export const tenantPredicate = (column: string) =>
  `${column} = NULLIF(current_setting('app.dealer_id', true), '')::uuid`;

// Task 17 adds "dms_worker" when that role exists.
type GrantRole = "dms_app";
type Privilege = "SELECT" | "INSERT" | "UPDATE" | "DELETE";

/**
 * ENABLE + FORCE row-level security, the tenant policy (USING + WITH CHECK) and, since there are
 * no default privileges (0006_least_privilege), the explicit grants for each role.
 */
export function tenantRlsSql(
  table: string,
  column = "dealer_id",
  opts: { grants?: Partial<Record<GrantRole, readonly Privilege[]>> } = {},
): string {
  if (!IDENT.test(table) || !IDENT.test(column)) {
    throw new Error("tenantRlsSql: table and column must be plain lowercase identifiers");
  }
  const t = `"app"."${table}"`;
  const p = tenantPredicate(column);
  return [
    `ALTER TABLE ${t} ENABLE ROW LEVEL SECURITY;`,
    `ALTER TABLE ${t} FORCE ROW LEVEL SECURITY;`,
    `CREATE POLICY "${table}_tenant_isolation" ON ${t} USING (${p}) WITH CHECK (${p});`,
    ...Object.entries(opts.grants ?? {}).map(([role, privs]) => {
      if (
        !privs?.length ||
        privs.some((x) => !["SELECT", "INSERT", "UPDATE", "DELETE"].includes(x))
      ) {
        throw new Error("tenantRlsSql: grants must list SELECT/INSERT/UPDATE/DELETE");
      }
      if (role !== "dms_app") throw new Error("tenantRlsSql: unknown role");
      return `GRANT ${privs.join(", ")} ON ${t} TO ${role};`;
    }),
  ].join("\n--> statement-breakpoint\n");
}
