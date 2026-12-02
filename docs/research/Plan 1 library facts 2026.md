# Rewrite Tasks 7–15 around verified 2026 library facts

The plan's stack still holds in late 2026, but several assumptions in Tasks 7–15 are now wrong or incomplete. **Better Auth 1.7.29** (pin ≥ 1.7.7 for two security fixes) works with the repo's Drizzle 0.45.4. It provides TOTP, backup codes and an account lockout, but it has **no "MFA completed" session flag, no step-up, and no absolute session timeout**, so mandatory MFA and the ≤ 10-minute step-up must be custom code. Its 30-day "trust device" and passkey sign-in paths both skip the TOTP gate. **pg-boss is now v12** (ESM, named export, Node ≥ 22.12, queues must be created before use). Under the plan's FORCE RLS design, a worker cannot list dealers at all. The only clean fix is a SECURITY DEFINER function owned by a dedicated `NOLOGIN BYPASSRLS` role, created by a superuser in bootstrap SQL. The same FORCE RLS design also breaks the plan's `pg_dump` backup unless the dump runs as a superuser or BYPASSRLS role. Hono 4.13 ships every hardening middleware the plan needs **except a rate limiter**. On the web side, **shadcn changed three times in 2026**: it now defaults to Base UI, uses the unified `radix-ui` package, and imports `cn` from a new package. As a result, a stock `shadcn init` breaks the approved-dependency list in four places. TanStack Query has deprecated `ensureQueryData`. Vite 8, Playwright 1.65 and axe 4.14 fit the plan with no new dependencies.

## Better Auth 1.7.29 fits Drizzle 0.45.4 but leaves MFA enforcement to us

**Version and advisories.** The latest stable is **`better-auth` 1.7.29** (2026-11-28); 1.8.0 is still in beta ([npm](https://registry.npmjs.org/better-auth)). Since 1.7, the Drizzle adapter ships as a separate package, `@better-auth/drizzle-adapter`, at the same exact version. Its peer range requires **`drizzle-orm` ≥ 0.45.2** ([npm](https://registry.npmjs.org/@better-auth/drizzle-adapter)), and the repo's pinned 0.45.4 satisfies it.

The low-severity advisory **GHSA-44jh-23m7-hpcf** lets concurrent requests exceed database-backed rate limits on Postgres. It affects versions `>= 1.6.17, < 1.7.7`, but only when `rateLimit.storage: "database"` is set ([GitHub advisory](https://github.com/advisories/GHSA-44jh-23m7-hpcf)). The advisory's prose still says the fix is "not available yet". That text is stale: npm shows 1.7.7 published on 2026-09-30, and its release notes list the fix, along with a **critical Magic Link account-takeover fix** (GHSA-965c-763c-88jm) ([v1.7.7 release](https://github.com/better-auth/better-auth/releases/tag/v1.7.7)). The plan should pin `better-auth` 1.7.29 exactly.

With pnpm's strict layout, code that imports the adapter's entry point directly also needs `@better-auth/drizzle-adapter` declared in `package.json`. The approved list does not name it, so get a one-line owner OK (it is the same project's own adapter).

**Schema generation.** The schema CLI is now the npm package **`auth`** (`pnpm dlx auth@latest generate`). The old `@better-auth/cli` stopped at 1.4.21 and bundles Drizzle 0.41 ([npm: auth](https://registry.npmjs.org/auth), [npm: @better-auth/cli](https://registry.npmjs.org/@better-auth/cli)).

**Tables Task 10 must migrate.** Core needs four tables: `user`, `session`, `account` (the password hash sits in `account.password` with `providerId = "credential"`) and `verification` ([core get-tables](https://unpkg.com/@better-auth/core@1.7.29/dist/db/get-tables.mjs)). The plugins add more:

| Source | Adds |
|---|---|
| `twoFactor` plugin | a `twoFactor` table (`secret`, `backupCodes`, `userId`, `verified`, `failedVerificationCount`, `lockedUntil`) and the column `user.twoFactorEnabled` ([schema](https://unpkg.com/better-auth@1.7.29/dist/plugins/two-factor/schema.mjs)) |
| passkey | a `passkey` table |
| `rateLimit.storage: "database"` | a `rateLimit` table |

Trusted-device records and 2FA challenge records live in `verification`, so they need no extra table.

**Mapping onto our schema.** Every model accepts `modelName` and a `fields` column map. The adapter accepts `usePlural`, `camelCase` and a Postgres `schemaName`. ID generation accepts a function, so **`advanced.database.generateId: () => newId()` keeps UUIDv7** ([init-options types](https://unpkg.com/@better-auth/core@1.7.29/dist/types/init-options.d.mts), [Drizzle adapter docs](https://www.better-auth.com/docs/adapters/drizzle)).

Better Auth lowercases emails itself, so a `citext` email column is redundant but harmless. That is an inference; it was not tested against the adapter's schema checks. The auth tables are not dealer-scoped, because a user can belong to several dealers. They therefore belong outside the forced-RLS tenant set, with plain grants to `dms_app`. That is a design consequence of our schema, not a library rule.

**What twoFactor provides.** `twoFactor()` gives:

- TOTP (6 or 8 digits, 30 s period), with the secret encrypted under the auth secret;
- 10 backup codes, **reversibly encrypted, not hashed**;
- 5 attempts per sign-in challenge;
- a 10-minute challenge cookie;
- a plugin rate limit of 3 requests per 10 s on `/two-factor/*`;
- **account lockout after 10 consecutive failures for 15 minutes, on by default**, returning HTTP 429 `ACCOUNT_TEMPORARILY_LOCKED` ([types](https://unpkg.com/better-auth@1.7.29/dist/plugins/two-factor/types.d.mts), [verify-two-factor](https://unpkg.com/better-auth@1.7.29/dist/plugins/two-factor/verify-two-factor.mjs)).

Enrollment works in two steps. `POST /two-factor/enable` creates an unverified row. `user.twoFactorEnabled` becomes true only after the first successful `verifyTotp` ([two-factor index](https://unpkg.com/better-auth@1.7.29/dist/plugins/two-factor/index.mjs)).

**What it does not do.** The gate covers only `/sign-in/email|username|phone-number`, and only for users who already have 2FA enabled. When it applies, it deletes the fresh session and returns `twoFactorRedirect: true`. Better Auth's own docs say passkeys, OAuth, magic link and other passwordless flows are **not gated** ([2FA docs](https://www.better-auth.com/docs/plugins/2fa)). Nothing on the session records that 2FA was completed. `session.freshAge` measures time since the session was created, not since the last MFA.

The plan therefore needs four pieces of custom code:

1. **`requireMfa` middleware.** It rejects any session whose user has `twoFactorEnabled !== true` with 403 `mfa_required`. This matches the existing Review Focus test `api rejects non-MFA session`.
2. **Step-up timestamp.** A `session.additionalFields.mfaVerifiedAt` column, set by an after-hook on `/two-factor/verify-totp`, backs the ≤ 10-minute step-up check. In-session verify calls skip the per-challenge counter. Account lockout still applies, but it was not confirmed for that path, so add our own attempt cap.
3. **Block trust-device.** Either block `trustDevice` in a before-hook or set `trustDeviceMaxAge` very low. The default 30-day skip contradicts "MFA mandatory for everyone".
4. **Backup-code storage.** Consider `storeBackupCodes: { encrypt, decrypt }` backed by `@dms/crypto`, instead of relying on the auth secret alone.

**Passkeys need an owner decision.** The plan's tech stack lists "twoFactor + passkey", but passkey support is a separate package, **`@better-auth/passkey` 1.7.29**, which pulls in SimpleWebAuthn v13 ([npm](https://registry.npmjs.org/@better-auth/passkey)). It is not on the approved list. Passkey sign-in also bypasses the TOTP gate, so the owner must also decide whether a passkey counts as MFA.

**Sessions, cookies and the bearer plugin.** `expiresIn` (7 days) slides forward whenever `updateAge` (1 day) has passed, and **there is no absolute timeout** ([session route](https://unpkg.com/better-auth@1.7.29/dist/api/routes/session.mjs)). If the spec wants one, compare `session.createdAt` in middleware. Cookies are `httpOnly`, `SameSite=Lax`, and get the `__Secure-` prefix on HTTPS ([cookies](https://unpkg.com/better-auth@1.7.29/dist/cookies/index.mjs)). Leave `cookieCache` off, so that a revoked session stops working at once.

The `bearer()` plugin turns `Authorization: Bearer` into a session cookie and exposes `set-auth-token` ([bearer](https://unpkg.com/better-auth@1.7.29/dist/plugins/bearer/index.mjs)). A cookie-only SPA should omit it. If a native wrapper later needs it, use `requireSignature: true`.

**Rate limiting.** It is **enabled only in production by default**. Set `rateLimit.enabled: true` explicitly so tests exercise it. In-memory storage is safe for one API process. If counts must be shared, the only custom storage hook is the atomic `customStorage.consume()`; separate get and set calls are no longer accepted ([init-options](https://unpkg.com/@better-auth/core@1.7.29/dist/types/init-options.d.mts)). Rate-limit keys use `x-forwarded-for` by default, so set `advanced.ipAddress.ipAddressHeaders` to match the real proxy.

**Breached-password check.** `haveIBeenPwned()` calls an external API and fails closed ([plugin](https://unpkg.com/better-auth@1.7.29/dist/plugins/haveibeenpwned/index.d.mts)), so it must be disabled in tests.

**Hono wiring and audit events.** Mount the handler with `app.all("/api/auth/*", c => auth.handler(c.req.raw))`, and read sessions with `auth.api.getSession({ headers: c.req.raw.headers })`. Cross-origin setups need CORS with an explicit origin and `credentials: true` ([Hono integration](https://www.better-auth.com/docs/integrations/hono)); a Vite dev proxy avoids CORS entirely. For audit events, `hooks.before` and `hooks.after` each accept **one** `createAuthMiddleware` function that branches on `ctx.path`. In after-hooks, `ctx.context.newSession` is `null` while a 2FA challenge is pending ([Hooks docs](https://www.better-auth.com/docs/concepts/hooks)). Password-failure lockout, as distinct from 2FA lockout, is not built in.

## FORCE RLS forces a dedicated BYPASSRLS role for the worker

**Why the worker can't list dealers.** Postgres applies FORCE ROW LEVEL SECURITY **only to the table owner**. Superusers and BYPASSRLS roles "always bypass" it ([PG16 RLS](https://www.postgresql.org/docs/16/ddl-rowsecurity.html), [ALTER TABLE](https://www.postgresql.org/docs/16/sql-altertable.html)). With FORCE on, even `dms_owner` sees zero `dealers` rows when `app.dealer_id` is unset. So Task 14's "daily per dealer" jobs and the login-time "which dealers is this user in" lookup have no working query today. A SECURITY DEFINER function owned by the table owner does not help, because FORCE applies to that owner too.

**Rejected alternatives.** A policy escape hatch such as `OR current_setting('app.list_all', true) = 'on'` is unsafe, because any session can set a custom GUC. It also breaks the CLAUDE.md rule that the policy must be exactly the `dealer_id = NULLIF(...)` expression. Giving the worker a BYPASSRLS login removes database-enforced isolation from every worker query.

**Recommended pattern.** A superuser creates `dms_tenant_lister NOLOGIN BYPASSRLS` in bootstrap SQL. It must be a superuser because "`CREATEROLE` does not confer the ability to grant or revoke the `BYPASSRLS` privilege" ([PG16 role attributes](https://www.postgresql.org/docs/16/role-attributes.html)). Grant that role only column-level `SELECT (id)` on `dealers`, plus whatever columns of `memberships` the lookup needs. Then, in **one transaction**:

1. create `list_dealer_ids()` and `dealers_for_user(uuid)` as `STABLE SECURITY DEFINER SET search_path = <schema>, pg_temp`;
2. `REVOKE ALL ... FROM PUBLIC`, because new functions are executable by PUBLIC by default;
3. grant EXECUTE only to the roles that need each function;
4. transfer ownership to `dms_tenant_lister`.

The Postgres docs prescribe that order to close the exposure window ([CREATE FUNCTION](https://www.postgresql.org/docs/16/sql-createfunction.html)). Public incidents from SECURITY DEFINER functions left with the default PUBLIC grant show the risk is real ([DEV write-up](https://dev.to/michelfaure/3-supabase-security-incidents-one-shared-root-cause-security-definer-inherits-execute-to-public-coa)). `LEAKPROOF` is unnecessary here and superuser-only.

**Tests to add to the leak suite:**

- `dms_app` sees zero dealers without a context;
- the enumeration function works without a context;
- `has_function_privilege('public', ...)` is false;
- no login role is a member of `dms_tenant_lister`.

**Unverified pieces.** The behavior rests on two documented rules: a definer function runs "with the privileges of the user that owns it", and BYPASSRLS roles always bypass RLS. No Postgres doc sentence states the combination directly, so an integration test must prove it. Managed Postgres providers may refuse BYPASSRLS roles entirely. That does not matter for Phase 1's Docker Postgres, where `POSTGRES_USER` is a superuser.

**Task 15 backups.** `pg_dump` sets `row_security = off`, and that setting *errors* rather than bypasses when a policy would filter rows ([PG16 RLS](https://www.postgresql.org/docs/16/ddl-rowsecurity.html), [CREATE ROLE](https://www.postgresql.org/docs/16/sql-createrole.html)). With FORCE on, a dump run as `dms_owner` (not a BYPASSRLS role) would therefore fail. This follows from the two quoted rules, but no test has confirmed it. `scripts/db-backup.sh` must run as the superuser, or as a separate BYPASSRLS backup role.

**pg-boss v12 changes Task 14's code shape.** The latest is **12.40.1**, requiring **Node ≥ 22.12** and Postgres ≥ 13 ([npm](https://registry.npmjs.org/pg-boss)). v12 is ESM-only with **no default export**: use `import { PgBoss } from 'pg-boss'` ([12.0.0 release](https://github.com/timgit/pg-boss/releases/tag/12.0.0)). Since v10, three behaviors matter:

- **queues must be created before `send` works**;
- handlers receive an **array** of jobs;
- **`retryLimit` defaults to 2**, so every handler must be idempotent ([10.0.0 release](https://github.com/timgit/pg-boss/releases/tag/10.0.0)).

Task 14's "notify exactly once each" test therefore depends on a unique key or `singletonKey`, not on pg-boss defaults.

`schedule(name, cron, data, { tz, key, missed })` sends to the queue with the same name. It deduplicates occurrences across instances ([scheduling docs](https://pgboss.io/api/scheduling)).

**Database role for the worker.** On `start()`, pg-boss creates and migrates its own `pgboss` schema unless you pass `migrate: false` and `createSchema: false` ([constructor docs](https://pgboss.io/api/constructor)). The plan's "owner URL" therefore works, but it gives the whole worker `dms_owner` rights. A better split:

- run pg-boss migrations as `dms_owner` from setup;
- start the runtime worker with `migrate: false`;
- give it only DML on `pgboss`.

No document lists the minimum grants for that runtime role, so find them by test.

**Enqueuing inside a tenant write.** `fromDrizzle(tx, sql)` lets the API enqueue a job inside the same transaction as a tenant write. In that case `dms_app` also needs DML on `pgboss` tables. `pgboss` tables have no `dealer_id` or RLS, so jobs must carry ids only, never PII. The worker reopens `withDealer(dealerId)` for each job.

## Hono 4.13 covers hardening except rate limiting

Hono is **4.13.23** and `@hono/node-server` is **2.1.11** ([npm](https://registry.npmjs.org/hono), [npm](https://registry.npmjs.org/@hono/node-server)). Node-server v2 needs Node ≥ 20, keeps the v1 API, and claims up to 2.3× throughput ([v2.0.0 release](https://github.com/honojs/node-server/releases/tag/v2.0.0)). The built-in middleware Tasks 8–10 need are all there:

| Middleware | Notes |
|---|---|
| `secureHeaders` | Sends HSTS, nosniff, `X-Frame-Options: SAMEORIGIN`, CORP/COOP same-origin and `Referrer-Policy: no-referrer` by default. **No CSP unless configured**; it includes a nonce helper ([docs](https://hono.dev/docs/middleware/builtin/secure-headers)). |
| `cors` | Origin may be a function. |
| `bodyLimit` | Throws `HTTPException(413)`. Map it in `onError` to keep the `AppError` envelope ([docs](https://hono.dev/docs/middleware/builtin/body-limit)). |
| `requestId` | **Accepts a client-supplied `X-Request-Id`** of ≤ 255 word characters ([docs](https://hono.dev/docs/middleware/builtin/request-id)). |
| `timeout` | Returns 504 but does not cancel the DB query. |

Two gotchas need code. Because `requestId` trusts the client header, the API must generate its own ID for `AppError.requestId` and audit rows, or log the client's ID separately. Because `timeout` does not cancel queries, pair it with `SET LOCAL statement_timeout` in `withDealer`. `dms_app` already has a 15 s role default.

**Rate limiting.** Hono has no official rate limiter. The third-party `hono-rate-limiter` is 0.5.4 and self-described as "still in development" ([npm](https://registry.npmjs.org/hono-rate-limiter), [Hono third-party list](https://hono.dev/docs/middleware/third-party)). For Phase 1's single process, a small fixed-window limiter using the injected `Clock`, keyed on `getConnInfo` from `@hono/node-server/conninfo`, needs no new dependency. Better Auth's own limiter already covers the auth routes.

**Typed RPC client (`hc<AppType>`).** It needs chained routes, `strict: true` on both sides, explicit status codes on `c.json`, and the same Hono version in client and server. It can slow tsserver as the app grows ([RPC guide](https://hono.dev/docs/guides/rpc)).

## shadcn's 2026 changes collide with the approved-dependency list

**Tailwind v4 and the monorepo.** Tailwind 4.3.5 needs only `@tailwindcss/vite` plus `@import "tailwindcss"` ([Tailwind Vite install](https://tailwindcss.com/docs/installation/using-vite)). It skips `node_modules`, so `apps/web` needs `@source` pointing at `packages/ui/src`, or a `source()` base ([detecting classes](https://tailwindcss.com/docs/detecting-classes-in-source-files)). For dark mode that Playwright can force, use class-based dark mode (`@custom-variant dark (&:where(.dark, .dark *))`) with an inline head script to avoid a flash on load ([dark mode](https://tailwindcss.com/docs/dark-mode)).

**What shadcn changed:**

- **July 2026:** `shadcn init` defaults to **Base UI** (`@base-ui/react`). Keeping Radix requires `-b radix` / `--base radix` on every non-interactive init ([changelog](https://raw.githubusercontent.com/shadcn-ui/ui/main/apps/v4/content/docs/changelog/2026-07-base-ui-default.mdx)).
- **February 2026:** Radix-style components import the **unified `radix-ui`** package rather than `@radix-ui/react-*` ([changelog](https://raw.githubusercontent.com/shadcn-ui/ui/main/apps/v4/content/docs/changelog/2026-02-radix-ui.mdx)).
- **September 2026:** every component imports `cn` from the **`cn`** package, which replaces `clsx` + `tailwind-merge` ([changelog](https://raw.githubusercontent.com/shadcn-ui/ui/main/apps/v4/content/docs/changelog/2026-09-cn.mdx)).

The live registry confirms the current `index` item depends on `class-variance-authority`, `cn`, `lucide-react` and `radix-ui`, with dev dependencies `tw-animate-css` and `shadcn` (for `shadcn/tailwind.css`). It also shows that the `sonner` wrapper imports **`next-themes`** ([registry index](https://ui.shadcn.com/r/styles/radix-nova/index.json), [sonner](https://ui.shadcn.com/r/styles/radix-nova/sonner.json)).

**Monorepo layout.** The monorepo guide wants a `components.json` in both `apps/web` and `packages/ui`, with matching style and an empty tailwind `config` ([monorepo docs](https://ui.shadcn.com/docs/monorepo)). Our aliases become `@dms/ui/...`.

**TanStack.** The plan's Router setup is still correct:

- `tanstackRouter({ target: 'react', autoCodeSplitting: true })`, placed before `react()` ([Router Vite install](https://tanstack.com/router/latest/docs/framework/react/installation/with-vite));
- `createRootRouteWithContext`;
- `beforeLoad` + `throw redirect()` in a pathless `_authenticated` layout ([authenticated routes](https://tanstack.com/router/latest/docs/framework/react/guide/authenticated-routes)).

The change is in Query. In 5.108.4, **`ensureQueryData`, `fetchQuery` and `prefetchQuery` are deprecated** in favor of `queryClient.query({ ...opts, staleTime: 'static' })`, and the Router docs now use that call in loaders ([QueryClient reference](https://tanstack.com/query/latest/docs/reference/QueryClient), [external data loading](https://tanstack.com/router/latest/docs/framework/react/guide/external-data-loading)). Also set `defaultPreload: 'intent'` with `defaultPreloadStaleTime: 0`, so Query alone decides freshness ([preloading](https://tanstack.com/router/latest/docs/framework/react/guide/preloading)).

**Tests and budget need nothing new.**

- **axe:** `@axe-core/playwright` 4.14.1 exports `AxeBuilder` ([npm tarball](https://registry.npmjs.org/@axe-core/playwright/-/playwright-4.14.1.tgz)). Run it with `.withTags([...])` and filter violations to `serious` or `critical`.
- **Light and dark runs:** Playwright 1.65.2 can emulate `colorScheme: 'dark'` ([emulation](https://playwright.dev/docs/emulation)).
- **Two servers:** `webServer` accepts an array, so one config can start the API and `vite preview` ([web server](https://playwright.dev/docs/test-webserver)).
- **PNG icons:** `page.screenshot({ omitBackground: true, clip })` renders transparent icons with no image library.
- **Bundle budget:** set `build.manifest: true`. Walk `dist/.vite/manifest.json` from the `isEntry` chunk through `imports` only (not `dynamicImports`), then gzip each file with `zlib` and sum the sizes ([Vite backend integration](https://vite.dev/guide/backend-integration)). That satisfies the "no `size-limit`" rule.
- **Version pin:** Vite is 8.4.0, and `@vitejs/plugin-react` 6.x requires `vite ^8` ([npm](https://registry.npmjs.org/@vitejs/plugin-react/latest)), so pin the two together.

| Item | Status | Recommended action |
|---|---|---|
| `@better-auth/drizzle-adapter` | needs approval (same-project adapter, exact-version twin of `better-auth`) | approve |
| `@better-auth/passkey` (+ SimpleWebAuthn) | needs approval; plan names passkey | approve or defer passkeys to a later plan |
| `radix-ui` (unified) | needs approval; replaces `@radix-ui/*` | approve |
| `cn` | needs approval; replaces `clsx` + `tailwind-merge` | approve, or keep a local `cn` and rewrite imports after every `shadcn add` |
| `tw-animate-css`, `shadcn` (dev) | needs approval; added by `init` | approve |
| `next-themes` | pulled in by the sonner wrapper | reject; replace `useTheme` with the app's own hook |
| `hono-rate-limiter` | 0.x third-party | reject; write a small `Clock`-based limiter |
| mandatory MFA, step-up, absolute timeout, trust-device block, password lockout | not in Better Auth | custom code (Task 10) |
| tenant and user-dealer enumeration | impossible under FORCE RLS without it | custom SQL + BYPASSRLS role (bootstrap) |
| bundle budget, PNG icons | covered by Vite manifest, `zlib`, Playwright | custom script, no new dependency |

## Conclusion

Most of the plan's risk is in the security model, not the libraries. Three plan rules decide what Tasks 7–15 must build: FORCE RLS on every tenant table, a NOBYPASSRLS app role, and "MFA mandatory for everyone". All three are stricter than what the libraries assume out of the box. Better Auth assumes MFA is optional. pg-boss assumes its role can create schemas. `pg_dump` assumes the owner can read its own rows. None of those assumptions hold here, so the rewrite should add explicit tasks or steps for:

- a superuser-run bootstrap SQL file (the BYPASSRLS lister role, a backup role, and pg-boss grants);
- an MFA-state design (the `mfaVerifiedAt` session field plus a ban on trusted devices);
- an ADR deciding whether passkeys count as a second factor.

Treat the dependency changes as one batch for the owner: shadcn's 2026 changes make the old `@radix-ui/*` + `clsx` + `tailwind-merge` approval obsolete, so one approval of `radix-ui`, `cn`, `tw-animate-css` and `shadcn` is cleaner than hand-patching every generated component.

Several claims still need proof by integration test before the plan relies on them:

- RLS bypass inside a SECURITY DEFINER function owned by a BYPASSRLS role;
- the minimum grants for a pg-boss runtime role started with `migrate: false`;
- whether Better Auth's account lockout also counts failures on the in-session (step-up) verify path;
- what `auth generate` actually emits for Drizzle 0.45.
