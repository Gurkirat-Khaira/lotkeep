// Catalog checks used by the leak suite (and later by a startup self-check). They read Postgres'
// own catalog, so a table, policy or grant added by hand or by a migration cannot hide.
// Run as the app role: the role checks describe whoever is connected.
import { sql } from "drizzle-orm";
import { getTableConfig } from "drizzle-orm/pg-core";
import {
  GLOBAL_TABLE_PRIVILEGES,
  GLOBAL_TABLES,
  listLocationTables,
  listTenantTables,
  ROOT_TABLE,
  ROOT_TABLE_PRIVILEGES,
} from "./registry";

type Exec = { execute: (q: ReturnType<typeof sql>) => Promise<{ rows: unknown[] }> };

/** SECURITY DEFINER functions in schema app that are allowed (each one needs a review). */
/**
 * SECURITY DEFINER functions allowed in schema app, keyed by exact signature (name plus argument
 * types, so an overload never slips through), with the roles allowed to EXECUTE them besides the
 * owner. Task 17 adds dms_worker to list_dealer_ids().
 */
export const SECURITY_DEFINER_ALLOWLIST: Readonly<Record<string, readonly string[]>> = {
  "list_dealer_ids()": [],
  "dealers_for_user(uuid)": ["dms_app"],
};

/** The only role allowed to own SECURITY DEFINER functions, and its pinned search_path. */
const DEFINER_OWNER = "dms_lister";
const DEFINER_SEARCH_PATH = "search_path=app, pg_temp";

export type CatalogReport = {
  /** Tenant tables (dealer_id, plus the root) whose RLS is not both enabled and forced. */
  unprotected: string[];
  /** Tenant tables without exactly one canonical policy (permissive, ALL, PUBLIC, exact predicate). */
  badPolicies: string[];
  /** Tenant tables whose dealer_id allows NULL. */
  nullableDealerId: string[];
  /** Tables in schema app that are neither registered, the root, nor in GLOBAL_TABLES. */
  unregistered: string[];
  /** Tables with location_id that were not registered with registerLocationTable. */
  locationNotRegistered: string[];
  /** Views, materialized views and foreign tables in schema app (they bypass table RLS). */
  forbiddenRelations: string[];
  /** Privileges, memberships or ownership the connected (app) role should not have. */
  roleProblems: string[];
  /** Global tables that look dealer-scoped (FK to a tenant table, or a *dealer* column). */
  globalTableProblems: string[];
  /** Tables where dms_app's actual SELECT/INSERT/UPDATE/DELETE differ from the declaration. */
  privilegeMismatches: string[];
  /** Allowlisted definer functions that are missing, mis-owned, unpinned or PUBLIC-executable,
   * and any membership in dms_lister other than dms_owner without INHERIT. */
  definerProblems: string[];
};

/** The predicate as Postgres stores it (pg_policies.qual / with_check). */
const canonical = (column: string) =>
  `(${column} = (NULLIF(current_setting('app.dealer_id'::text, true), ''::text))::uuid)`;

type Rel = {
  name: string;
  kind: string;
  rls: boolean;
  force: boolean;
  partition: boolean;
  dealer_notnull: boolean | null; // null: no dealer_id column
  has_location: boolean;
};
type Policy = {
  table: string;
  name: string;
  permissive: string;
  roles: string;
  cmd: string;
  qual: string | null;
  with_check: string | null;
};

export async function checkCatalog(db: Exec): Promise<CatalogReport> {
  const rels = (
    await db.execute(sql`
      select c.relname as name, c.relkind::text as kind, c.relrowsecurity as rls,
        c.relforcerowsecurity as force, c.relispartition as partition,
        (select a.attnotnull from pg_attribute a where a.attrelid = c.oid
          and a.attname = 'dealer_id' and not a.attisdropped) as dealer_notnull,
        exists (select 1 from pg_attribute a where a.attrelid = c.oid
          and a.attname = 'location_id' and not a.attisdropped) as has_location
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'app' and c.relkind in ('r', 'p', 'v', 'm', 'f')
      order by 1`)
  ).rows as Rel[];
  const policies = (
    await db.execute(sql`
      select tablename as "table", policyname as name, permissive, roles::text as roles, cmd,
        qual, with_check
      from pg_policies where schemaname = 'app'`)
  ).rows as Policy[];

  const tablesOnly = rels.filter((r) => r.kind === "r" || r.kind === "p");
  const tenant = tablesOnly.filter((r) => r.dealer_notnull !== null || r.name === ROOT_TABLE);
  const registered = new Set(listTenantTables().map((e) => e.name));
  const locationRegistered = new Set(listLocationTables().map((t) => getTableConfig(t).name));
  const global = new Set<string>(GLOBAL_TABLES);
  const KIND: Record<string, string> = { v: "view", m: "materialized view", f: "foreign table" };

  const badPolicies: string[] = [];
  for (const t of tenant) {
    const own = policies.filter((p) => p.table === t.name);
    if (own.length !== 1) {
      badPolicies.push(`${t.name}: expected 1 policy, found ${own.length}`);
      continue;
    }
    const p = own[0] as Policy;
    const want = canonical(t.name === ROOT_TABLE ? "id" : "dealer_id");
    const ok =
      p.permissive === "PERMISSIVE" &&
      p.cmd === "ALL" &&
      p.roles === "{public}" &&
      p.qual === want &&
      p.with_check === want;
    if (!ok) badPolicies.push(`${t.name}: policy ${p.name} is not the canonical tenant policy`);
  }

  return {
    unprotected: tenant.filter((r) => !(r.rls && r.force)).map((r) => r.name),
    badPolicies,
    nullableDealerId: tablesOnly.filter((r) => r.dealer_notnull === false).map((r) => r.name),
    unregistered: tablesOnly
      .filter((r) => !registered.has(r.name) && r.name !== ROOT_TABLE && !global.has(r.name))
      .map((r) => (r.partition ? `${r.name} (partition)` : r.name)),
    locationNotRegistered: tablesOnly
      .filter((r) => r.has_location && !locationRegistered.has(r.name))
      .map((r) => r.name),
    forbiddenRelations: rels.filter((r) => KIND[r.kind]).map((r) => `${r.name} (${KIND[r.kind]})`),
    roleProblems: await roleProblems(db),
    privilegeMismatches: await privilegeMismatches(db),
    definerProblems: await definerProblems(db),
    globalTableProblems: await globalTableProblems(db, new Set(tenant.map((t) => t.name))),
  };
}

async function roleProblems(db: Exec): Promise<string[]> {
  const problems: string[] = [];
  const [role] = (
    await db.execute(sql`
      select rolsuper, rolbypassrls, rolcreatedb, rolcreaterole, rolreplication,
        has_database_privilege(current_database(), 'CREATE') as db_create,
        has_database_privilege(current_database(), 'TEMP') as db_temp
      from pg_roles where rolname = current_user`)
  ).rows as {
    rolsuper: boolean;
    rolbypassrls: boolean;
    rolcreatedb: boolean;
    rolcreaterole: boolean;
    rolreplication: boolean;
    db_create: boolean;
    db_temp: boolean;
  }[];
  if (!role) return ["current role not found"];
  for (const [flag, on] of Object.entries(role)) if (on) problems.push(`has ${flag}`);

  const schemas = (
    await db.execute(sql`
      select nspname as name, has_schema_privilege(oid, 'USAGE') as usage,
        has_schema_privilege(oid, 'CREATE') as can_create
      from pg_namespace
      where nspname not like 'pg\\_%' and nspname <> 'information_schema'`)
  ).rows as { name: string; usage: boolean; can_create: boolean }[];
  for (const s of schemas) {
    if (s.can_create) problems.push(`CREATE on schema ${s.name}`);
    if (s.usage && s.name !== "app") problems.push(`USAGE on schema ${s.name}`);
  }

  const [owned] = (
    await db.execute(sql`
      select
        (select count(*)::int from pg_class where relowner = (select oid from pg_roles where rolname = current_user))
        + (select count(*)::int from pg_namespace where nspowner = (select oid from pg_roles where rolname = current_user))
        + (select count(*)::int from pg_proc where proowner = (select oid from pg_roles where rolname = current_user))
        as n`)
  ).rows as { n: number }[];
  if ((owned?.n ?? 0) > 0) problems.push(`owns ${owned?.n} objects`);

  // Membership in any role (e.g. dms_owner) would allow SET ROLE around RLS.
  const memberOf = (
    await db.execute(sql`
      select r.rolname as name from pg_auth_members m join pg_roles r on r.oid = m.roleid
      where m.member = (select oid from pg_roles where rolname = current_user)`)
  ).rows as { name: string }[];
  for (const m of memberOf) problems.push(`member of role ${m.name}`);

  // TRUNCATE ignores RLS; TRIGGER and REFERENCES are never needed by the app.
  const tablePrivs = (
    await db.execute(sql`
      select c.relname as name,
        has_table_privilege(c.oid, 'TRUNCATE') as truncate,
        has_table_privilege(c.oid, 'TRIGGER') as trigger,
        has_table_privilege(c.oid, 'REFERENCES') as refs,
        has_table_privilege(c.oid, 'UPDATE') as upd,
        has_table_privilege(c.oid, 'DELETE') as del,
        has_table_privilege(c.oid, 'INSERT') as ins
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'app' and c.relkind in ('r', 'p')`)
  ).rows as {
    name: string;
    truncate: boolean;
    trigger: boolean;
    refs: boolean;
    upd: boolean;
    del: boolean;
    ins: boolean;
  }[];
  for (const t of tablePrivs) {
    if (t.truncate) problems.push(`TRUNCATE on app.${t.name}`);
    if (t.trigger) problems.push(`TRIGGER on app.${t.name}`);
    if (t.refs) problems.push(`REFERENCES on app.${t.name}`);
    const allowed = (GLOBAL_TABLE_PRIVILEGES as Record<string, readonly string[]>)[t.name];
    if (allowed) {
      for (const [priv, has] of [
        ["UPDATE", t.upd],
        ["DELETE", t.del],
        ["INSERT", t.ins],
      ] as const) {
        if (has && !allowed.includes(priv)) problems.push(`${priv} on global table app.${t.name}`);
      }
    }
  }

  const definers = (
    await db.execute(sql`
      select p.proname || '(' || oidvectortypes(p.proargtypes) || ')' as sig
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'app' and p.prosecdef`)
  ).rows as { sig: string }[];
  for (const d of definers) {
    if (!(d.sig in SECURITY_DEFINER_ALLOWLIST)) problems.push(`SECURITY DEFINER app.${d.sig}`);
  }
  return problems;
}

/** A global table must not reference dealers or tenant tables, nor carry a dealer column. */
async function globalTableProblems(db: Exec, tenantTables: Set<string>): Promise<string[]> {
  const problems: string[] = [];
  const fks = (
    await db.execute(sql`
      select src.relname as "from", dst.relname as "to"
      from pg_constraint k
      join pg_class src on src.oid = k.conrelid
      join pg_class dst on dst.oid = k.confrelid
      join pg_namespace n on n.oid = src.relnamespace
      where k.contype = 'f' and n.nspname = 'app'`)
  ).rows as { from: string; to: string }[];
  const cols = (
    await db.execute(sql`
      select table_name as "table", column_name as "column" from information_schema.columns
      where table_schema = 'app' and column_name like '%dealer%'`)
  ).rows as { table: string; column: string }[];
  for (const g of GLOBAL_TABLES) {
    for (const fk of fks) {
      if (fk.from === g && tenantTables.has(fk.to)) problems.push(`${g} references ${fk.to}`);
    }
    for (const c of cols) if (c.table === g) problems.push(`${g} has column ${c.column}`);
  }
  return problems;
}

const PRIVS = [
  "SELECT",
  "INSERT",
  "UPDATE",
  "DELETE",
  "TRUNCATE",
  "REFERENCES",
  "TRIGGER",
] as const;
const COLUMN_PRIVS = ["SELECT", "INSERT", "UPDATE", "REFERENCES"] as const;

/**
 * Compares dms_app's actual privileges with what each relation declared. It always checks the role
 * `dms_app` by name (whatever role this session is), counts PUBLIC grants and memberships, and
 * covers column-level grants, TRUNCATE/REFERENCES/TRIGGER, sequences, undeclared relations and
 * declared relations that don't exist.
 */
async function privilegeMismatches(db: Exec): Promise<string[]> {
  const declared = new Map<string, readonly string[]>([
    ...listTenantTables().map((e) => [e.name, e.app] as const),
    [ROOT_TABLE, ROOT_TABLE_PRIVILEGES],
    ...Object.entries(GLOBAL_TABLE_PRIVILEGES as Record<string, readonly string[]>),
  ]);
  const rows = (
    await db.execute(sql`
      select c.relname as name,
        ${sql.join(
          PRIVS.map(
            (p) => sql`has_table_privilege('dms_app', c.oid, ${p}) as ${sql.raw(`"t_${p}"`)}`,
          ),
          sql`, `,
        )},
        ${sql.join(
          COLUMN_PRIVS.map(
            (p) => sql`has_any_column_privilege('dms_app', c.oid, ${p}) as ${sql.raw(`"c_${p}"`)}`,
          ),
          sql`, `,
        )},
        case when c.relkind = 'S' then
          has_sequence_privilege('dms_app', c.oid, 'USAGE')
          or has_sequence_privilege('dms_app', c.oid, 'SELECT')
          or has_sequence_privilege('dms_app', c.oid, 'UPDATE')
        else false end as seq_any
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'app' and c.relkind in ('r', 'p', 'v', 'm', 'f', 'S')`)
  ).rows as Record<string, unknown>[];

  const problems: string[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    const name = String(row.name);
    seen.add(name);
    const table = PRIVS.filter((p) => row[`t_${p}`] === true);
    const columnOnly = COLUMN_PRIVS.filter((p) => row[`c_${p}`] === true && !table.includes(p));
    const want = declared.get(name);
    if (!want) {
      if (table.length || columnOnly.length || row.seq_any === true) {
        problems.push(`${name}: dms_app has privileges on an undeclared relation`);
      }
      continue;
    }
    const extra = table.filter((p) => !want.includes(p));
    const missing = want.filter((p) => !table.includes(p as (typeof PRIVS)[number]));
    const declaredText = [...want].join(",");
    if (extra.length)
      problems.push(`${name}: dms_app has ${extra.join(",")}, declared ${declaredText}`);
    if (columnOnly.length) {
      problems.push(
        `${name}: dms_app has column-level ${columnOnly.join(",")}, declared ${declaredText}`,
      );
    }
    if (missing.length)
      problems.push(`${name}: dms_app lacks ${missing.join(",")}, declared ${declaredText}`);
  }
  for (const name of declared.keys()) {
    if (!seen.has(name)) problems.push(`${name}: declared but missing`);
  }
  return problems;
}

async function definerProblems(db: Exec): Promise<string[]> {
  const problems: string[] = [];
  // A NULL proacl means the default ACL: owner plus PUBLIC EXECUTE.
  const fns = (
    await db.execute(sql`
      select p.proname || '(' || oidvectortypes(p.proargtypes) || ')' as sig,
        pg_get_userbyid(p.proowner) as owner,
        coalesce(p.proconfig, '{}')::text[] as config,
        case when p.proacl is null then array[pg_get_userbyid(p.proowner)::text, 'PUBLIC']
          else coalesce((select array_agg(distinct case when x.grantee = 0 then 'PUBLIC'
                                                   else pg_get_userbyid(x.grantee) end)
                         from aclexplode(p.proacl) x where x.privilege_type = 'EXECUTE'), '{}')
        end::text[] as executors
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'app' and p.prosecdef`)
  ).rows as { sig: string; owner: string; config: string[]; executors: string[] }[];
  for (const [sig, allowed] of Object.entries(SECURITY_DEFINER_ALLOWLIST)) {
    const fn = fns.find((f) => f.sig === sig);
    if (!fn) {
      problems.push(`${sig}: missing`);
      continue;
    }
    if (fn.owner !== DEFINER_OWNER)
      problems.push(`${sig}: owned by ${fn.owner}, expected ${DEFINER_OWNER}`);
    if (!fn.config.includes(DEFINER_SEARCH_PATH)) {
      problems.push(`${sig}: search_path is not pinned to app, pg_temp`);
    }
    const executors = fn.executors.filter((r) => r !== fn.owner);
    for (const r of executors) {
      if (!allowed.includes(r)) {
        problems.push(`${sig}: executable by ${r} (allowed: ${allowed.join(",") || "none"})`);
      }
    }
    for (const r of allowed)
      if (!executors.includes(r)) problems.push(`${sig}: not executable by ${r}`);
  }

  // Members of an allowed role can call the function too, so every allowed role must have none.
  const allowedRoles = [...new Set(Object.values(SECURITY_DEFINER_ALLOWLIST).flat())];
  if (allowedRoles.length > 0) {
    const inherited = (
      await db.execute(sql`
        select distinct r.rolname as role, m.rolname as member
        from pg_auth_members a join pg_roles r on r.oid = a.roleid join pg_roles m on m.oid = a.member
        where r.rolname in (${sql.join(
          allowedRoles.map((x) => sql`${x}`),
          sql`, `,
        )})
        order by 1, 2`)
    ).rows as { role: string; member: string }[];
    for (const i of inherited) {
      problems.push(`${i.role}: member ${i.member} (could call its SECURITY DEFINER functions)`);
    }
  }

  const lister = (
    await db.execute(sql`
      select r.rolcanlogin as login,
        coalesce((select json_agg(x) from (
            select m.rolname as member, bool_or(a.inherit_option) as inherit,
              bool_or(a.admin_option) as admin
            from pg_auth_members a join pg_roles m on m.oid = a.member
            where a.roleid = r.oid group by m.rolname order by m.rolname) x), '[]') as members,
        coalesce((select json_agg(m.rolname) from pg_auth_members a
          join pg_roles o on o.oid = a.roleid join pg_roles m on m.oid = a.member
          where o.rolname = 'dms_owner'), '[]') as owner_members,
        (select count(*)::int from pg_proc where proowner = r.oid)
          + (select count(*)::int from pg_class where relowner = r.oid)
          + (select count(*)::int from pg_namespace where nspowner = r.oid)
          + (select count(*)::int from pg_type where typowner = r.oid) as owned,
        coalesce((select json_agg(g order by g) from (
            select n.nspname || '.' || c.relname || ':' || p.priv as g
            from pg_class c join pg_namespace n on n.oid = c.relnamespace
            cross join unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES',
                                    'TRIGGER']) p(priv)
            where n.nspname not in ('pg_catalog', 'information_schema') and n.nspname not like 'pg\\_%'
              and c.relkind in ('r', 'p', 'v', 'm', 'f')
              and has_table_privilege(r.oid, c.oid, p.priv)
            union all
            select n.nspname || '.' || c.relname || ':' || p.priv || ' (column-level)'
            from pg_class c join pg_namespace n on n.oid = c.relnamespace
            cross join unnest(array['SELECT','INSERT','UPDATE','REFERENCES']) p(priv)
            where n.nspname not in ('pg_catalog', 'information_schema') and n.nspname not like 'pg\\_%'
              and c.relkind in ('r', 'p', 'v', 'm', 'f')
              and has_any_column_privilege(r.oid, c.oid, p.priv)
              and not has_table_privilege(r.oid, c.oid, p.priv)
            union all
            select n.nspname || '.' || c.relname || ':' || p.priv
            from pg_class c join pg_namespace n on n.oid = c.relnamespace
            cross join unnest(array['USAGE','SELECT','UPDATE']) p(priv)
            where n.nspname not in ('pg_catalog', 'information_schema') and n.nspname not like 'pg\\_%'
              and c.relkind = 'S' and has_sequence_privilege(r.oid, c.oid, p.priv)) t), '[]')
          as table_privs
      from pg_roles r where r.rolname = ${DEFINER_OWNER}`)
  ).rows as {
    login: boolean;
    members: { member: string; inherit: boolean; admin: boolean }[];
    owner_members: string[];
    owned: number;
    table_privs: string[];
  }[];
  const role = lister[0];
  if (!role)
    return [...problems, `${DEFINER_OWNER}: role is missing (run scripts/db-bootstrap.sh)`];
  if (role.login) problems.push(`${DEFINER_OWNER}: can log in`);
  for (const m of role.members) {
    if (m.member !== "dms_owner" || m.inherit || m.admin) {
      const how = [m.inherit && "INHERIT", m.admin && "ADMIN"].filter(Boolean).join(", ");
      problems.push(`${DEFINER_OWNER}: member ${m.member}${how ? ` with ${how}` : ""}`);
    }
  }
  // Anyone granted dms_owner could SET ROLE through it to dms_lister.
  for (const m of role.owner_members)
    problems.push(`dms_owner: member ${m} (can reach ${DEFINER_OWNER})`);
  if (role.owned !== Object.keys(SECURITY_DEFINER_ALLOWLIST).length) {
    problems.push(
      `${DEFINER_OWNER}: owns ${role.owned} objects, expected only the allowlisted functions`,
    );
  }
  const allowedPrivs = new Set(["app.dealers:SELECT", "app.memberships:SELECT"]);
  for (const tp of role.table_privs)
    if (!allowedPrivs.has(tp)) problems.push(`${DEFINER_OWNER}: has ${tp}`);
  return problems;
}
