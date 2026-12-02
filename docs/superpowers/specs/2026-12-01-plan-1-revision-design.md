# Plan 1 revision (v6): design

- **Date:** 2026-12-01
- **Owner:** Gurkirat (Kirat) Singh Khaira
- **Status:** ready for owner approval (builder check done, owner decisions in §6)
- **Changes:** `docs/superpowers/plans/2026-11-25-plan-1-foundation.md` (Tasks 7–15 rewritten; Tasks 1–6 unchanged and ticked)
- **Inputs:**
  - what happened in Tasks 1–6 (ADRs 0001–0006, progress notes);
  - the research report "Plan 1 library facts 2026" (versions checked 2026-12-01). It is copied into the repo as `docs/research/Plan 1 library facts 2026.md`.

## 1. Intent

The owner wants the rest of Plan 1 to be stronger before more code is written. That means two things:
- it carries forward what Tasks 1–6 taught us;
- it names the real, current library APIs.

Each of Tasks 1–6 needed one to three rounds of review fixes, mostly for gaps the plan didn't anticipate:
- RLS blind spots;
- PII in error messages;
- key-shredding races;
- migration numbering.

The goal is for Tasks 7–15 to arrive with these designed in, so reviews find less.

## 2. Goals, non-goals, anti-goals

**Goals**
- Rewrite Tasks 7–15 so that each task has:
  - exact files, exported names and named tests;
  - current package versions;
  - the extra security work the research showed is needed.
- Add a "Lessons from Tasks 1–6" section and a per-task checklist that the plan's Definition of Done points to.
- Split work that is too big for one reviewable PR (Task 13).
- Close the two design gaps found while revising the plan:
  - listing dealers under forced RLS (needed by the worker, login, master-key rotation and backups);
  - Better Auth's tables and roles versus our grants and leak guards.

**Non-goals**
- Plans 2–9.
- Changing the spec's product decisions: stack, tenancy model, MFA for everyone, entitlements.
- Rewriting Tasks 1–6. They are done; corrections live in ADRs.

**Anti-goals**
- Loosening any rule so a library fits more easily. Examples: giving the app role BYPASSRLS, dropping FORCE RLS, letting "trust this device" skip MFA, or adding an env flag.
- New dependencies without the owner's OK. They are listed in §6.

## 3. Constraints

The constraints are CLAUDE.md, the spec (v5.2), the plan's Global Constraints and the approved-dependency list. On top of those:
- **Owner preferences:** ask before every commit and every merge; no attribution lines.
- **Package age:** pnpm `minimumReleaseAge: 1440`. Versions are pinned exactly, and anything newer than a day is installed later.
- **Node:** 22.23.5, which meets pg-boss 12's requirement of Node 22.12 or later.

## 4. Approaches considered (for the revision itself)

| Approach | Trade-off | Status |
|---|---|---|
| **A. Revise the plan file in place (v6)** | One source of truth; `/plan-next` and the session hook keep working; one large doc diff to review | **chosen by the owner** |
| B. A new plan file for Tasks 7+ | Clean history, but two files with open boxes; the hook shows the old one first | rejected |
| C. An addendum and ADRs only | Least work, but every session must merge two sets of instructions; that is how drift starts | rejected |

## 5. What changes, task by task

### 5.0 Plan-wide changes
- **Version line:** v6. The header says Tasks 1–6 were built to v5.
- **"Lessons from Tasks 1–6" section**, each lesson linked to its ADR:
  - migrations are named, never numbered (`pnpm db:generate --name <x>`; drizzle-kit picks the number);
  - every DB error that may be logged goes through `DbError` / `withDealer`;
  - FORCE RLS applies to the owner too, so seeding uses `asOwner(dealerId, …)`;
  - packages with DB tests use `dbTestConfig("<prefix>")`, and `@dms/db/testing` is for tests only;
  - the test app pool has one connection, so concurrency tests release in `finally`;
  - the leak suite is privilege-aware, so append-only tables are fine;
  - every new table is registered, and `checkCatalog` must stay green: one canonical policy, no views, no extra grants, no unlisted SECURITY DEFINER functions;
  - logs and error messages never contain values; redaction works on key names.
- **Per-task checklist,** added to the Definition of Done:
  1. TDD;
  2. `pnpm verify`;
  3. register new tables;
  4. `checkCatalog` green;
  5. security review;
  6. summarize the diff and **ask the owner before committing**;
  7. one PR, squash-merged after approval.
- **Updated dependency pins**, current on 2026-12-01:

  | Package | Pin |
  |---|---|
  | `better-auth` | 1.7.29 (needs ≥ 1.7.7: GHSA-44jh-23m7-hpcf, GHSA-965c-763c-88jm) |
  | `@better-auth/drizzle-adapter` | 1.7.29 |
  | `pg-boss` | 12.40.1 |
  | `hono` | 4.13.23 |
  | `@hono/node-server` | 2.1.11 |
  | `vite` | 8.4.0 |
  | `@vitejs/plugin-react` | 6.3.0 |
  | `@tanstack/react-router` | 1.170.46 |
  | `@tanstack/router-plugin` | 1.170.0 |
  | `@tanstack/react-query` | 5.108.4 |
  | `tailwindcss` / `@tailwindcss/vite` | 4.3.5 |
  | `react` | 19.3.1 |
  | `@playwright/test` | 1.65.2 |
  | `@axe-core/playwright` | 4.14.1 |

- **Review Focus** gains three pinned tests:
  - `app cannot list all dealers`;
  - `trust-device cannot skip MFA`;
  - `backup runs as a role that sees every dealer`.

### 5.1 New Task 7: dealer listing under forced RLS (inserted before the audit log; later tasks renumber +1)

**Problem.** FORCE RLS applies to the table owner as well. Only superusers and BYPASSRLS roles bypass it, and only a superuser can create a BYPASSRLS role. So nothing can currently list dealers. Four things need that:
- the worker's per-dealer jobs;
- master-key rotation (today it takes dealer ids by hand; ADR 0006);
- the dealer switcher, which needs the dealers a logged-in user belongs to;
- backups.

**Design.** This is a builder call, made after the builder check.
- The container init SQL runs as superuser and creates **only the role**:
  `dms_lister NOLOGIN BYPASSRLS`. It then runs
  `GRANT dms_lister TO dms_owner WITH INHERIT FALSE, SET TRUE` (Postgres 16 grant options).
- With that grant, `dms_owner` can make `dms_lister` the owner of an object, but it **never
  inherits BYPASSRLS** in its own sessions. This adds no real power: as the table owner,
  `dms_owner` can already turn RLS off on its tables.
- So a **normal migration** (`db:generate --custom --name dealer_listing`) creates both
  functions and runs `ALTER FUNCTION … OWNER TO dms_lister`, plus `GRANT SELECT` on
  `dealers`/`memberships` to `dms_lister`. Every database built from migrations has them:
  `dms`, the test template and restored copies. Tests and CI need no superuser access.
- A later migration that changes `memberships` or `membership_role` must recreate the functions.
  The catalog check catches drift: it tests that the functions exist and that their owner and
  settings are right.
- The two functions:
  - `app.list_dealer_ids() returns setof uuid`;
  - `app.dealers_for_user(p_user uuid) returns table(dealer_id uuid, membership_id uuid, role app.membership_role)`.
    It returns only active memberships.
- Both functions are `SECURITY DEFINER`, `SET search_path = app, pg_temp` and `STABLE`, and return
  ids and roles only.
- `REVOKE EXECUTE … FROM PUBLIC` runs in the same migration.
- Who may call them:
  - `dealers_for_user`: `dms_app`, called only with the user id from a verified session;
  - `list_dealer_ids`: only the new `dms_worker` role (Task 17), **not** `dms_app`.
- `SECURITY_DEFINER_ALLOWLIST` adds the two names. `checkCatalog` also checks:
  - their owner is `dms_lister`;
  - their `search_path` is pinned;
  - PUBLIC can't execute them;
  - the only member of `dms_lister` is `dms_owner`, with INHERIT false.
- `rotateMasterKey` keeps its explicit `dealerIds` argument. An ops script supplies the ids
  from `list_dealer_ids`.
- Existing dev databases need the new role once: an idempotent `scripts/db-bootstrap.sh`
  (superuser, inside the container) creates it. `pnpm dev:up` runs it, so a reset isn't needed.

**Tests:**
- `app cannot list all dealers`;
- `dealers_for_user returns only that user's active memberships`;
- `lister functions return no row data`;
- `public cannot execute lister functions`;
- `no login role is a member of dms_lister`;
- `catalog rejects a definer function without pinned search_path` (self-test).

**Why not the alternatives:**
- A BYPASSRLS login role for the worker: one worker bug would leak across tenants.
- An RLS policy exception keyed on a session setting: any session can set it, and it breaks the exact-policy rule.

### 5.2 Task 8: hash-chained audit log (was Task 7)
Same as the plan, plus:
- **Migration:** created by `db:generate --name audit`.
- **Append-only:**
  - `dms_app` gets INSERT and SELECT only (UPDATE, DELETE and TRUNCATE revoked), plus the trigger;
  - `audit_events` is registered with the leak suite, whose privilege-aware checks pass for append-only tables.
- **meta:** rejected via `isSensitiveKey`, at any depth.
- **Concurrency:** appends take `pg_advisory_xact_lock(hashtextextended('dms:audit|'||dealer_id, 0))`; `hashtextextended` replaces `hashtext`, as in `data_keys`.
- **Verification:** `verifyAuditChain(dealerId)` runs under `withDealer`.
- **Canonical JSON:** a small sorted-key serializer in `@dms/core` (`canonicalJson`), with a test that key order doesn't change the hash.
- **Time:** `at` comes from the injected `Clock`.

### 5.3 Task 9: hardened Hono API (was Task 8)
Same as the plan, plus:
- **Request ids:** generated server-side (UUIDv7). A client `X-Request-Id` is ignored, because the request id goes into audit rows.
- **`secureHeaders`:** an explicit CSP (`default-src 'self'; frame-ancestors 'none'`), since Hono sends none by default.
- **`bodyLimit`:** its `onError` returns the `AppError` envelope (413 `payload_too_large`).
- **Timeouts:** the role-level `statement_timeout = 15s` (Task 2) caps every query. Hono's `timeout` doesn't cancel queries, so it isn't used.
- **Rate limiter:** our own small in-memory token bucket that uses the injected `Clock`. There is no official Hono limiter.
- **Dealer context:** the `X-Dealer-Id` membership check runs inside `withDealer(X)`, which RLS allows, so it doesn't need the lister.
- **Typed client:** routes are chained, and the server and client share one Hono version.
- **Test databases:** `dbTestConfig("api")`.

### 5.4 Task 10: location context and location leak suite (was Task 9)
Unchanged apart from the per-task checklist. It uses `listLocationTables()`, which throws if the registry is empty.

### 5.5 Task 11: login with mandatory MFA (was Task 10)
**Roles and tables**
- A new `dms_auth` login role is used only by Better Auth's adapter. It has:
  - full rights on the auth tables;
  - SELECT and UPDATE on the auth-owned columns of `users`;
  - **no rights on tenant tables.**
- `dms_app` keeps SELECT-only on `users` and SELECT on `session` (for `requireSession`), and gets no access to `account`, `verification` or `two_factor`.
- Better Auth's `user` model maps onto `app.users` via `modelName`/`fields`. Migrations add `name`, `email_verified`, `image`, `updated_at` and `two_factor_enabled` to `users`.
- New global tables: `session`, `account`, `verification`, `two_factor`, plus `auth_failures` for our password lockout. All are listed in `GLOBAL_TABLES` with exact `GLOBAL_TABLE_PRIVILEGES` per role. The catalog check gains "a global table has no dealer column".
- IDs use `generateId: () => newId()`. The schema is generated once with `pnpm dlx auth@1.7.29 generate`, then hand-ported to our Drizzle schema files.

**Better Auth settings**
- `twoFactor`: TOTP plus 10 backup codes. Lockout matches the plan's rule,
  `accountLockout: { maxFailedAttempts: 5, durationSeconds: 900 }`, with a test that also covers
  the step-up path. Better Auth's default is 10 failures, which would loosen the rule.
- **`trustDevice` is disabled.**
- Sessions: `expiresIn: 30 min` and `updateAge: 1 min`, which gives the 30-minute idle limit.
- Rate limiting: enabled explicitly, with memory storage (single API process in Phase 1), and the IP header set for the proxy.
- `haveIBeenPwned()` is on, and off in tests.
- **Sign-up is off** (`disableSignUp`). Seed and test helpers create users through `dms_auth`.
- Passkeys come from `@better-auth/passkey` with `userVerification: "required"`, and a passkey
  sign-in counts as MFA.
- `bearer({ requireSignature: true })` stays, because the spec says the API accepts bearer
  tokens from day one. The test `bearer token from a TOTP-verified login works for API calls`
  stays.

**Custom code (Better Auth doesn't do these)**
- `requireMfa`: 403 `mfa_required` unless the user has `two_factor_enabled` **and** the session's `mfa_verified_at` is set. That column is set by an after-hook on TOTP or backup-code verification, and on passkey sign-in if passkeys count as MFA (§6).
- **Enrollment:** an enrollment-only allowlist of routes.
- `requireRecentMfa(10 min)`: compares `mfa_verified_at` with the `Clock`. A step-up verification endpoint shares the lockout.
- `requireSession`: enforces a **12-hour absolute limit** from `session.created_at`.
- **Password lockout:** an after-hook on sign-in failure writes `auth_failures` (5 failures in 15 min → 15-minute lock → 429). The response is identical for unknown and known emails.
- **Audit:** an after-hook writes `auth.*` events. A global login has no dealer, so `auth.login` is written under each dealer listed by `dealers_for_user`. This is a builder call, and the ADR records it.
- **New setting:** `DMS_AUTH_SECRET` in `@dms/config` and `.env.example`; `gen-env.sh` fills it.

**New tests:** `trust-device cannot skip MFA`, `absolute session limit 12h`, `auth role cannot read tenant tables`, `app role cannot read account or two_factor`.

### 5.6 Task 12: entitlements and ee locations (was Task 11)
Unchanged apart from the checklist. `dealer_licenses` is registered.

### 5.7 Task 13: customers with masked PII (was Task 12)
Same as the plan, plus:
- **Blind index per column:** `getBlindIndexKey(tx, dealerId, "ssn")` / `"dl"`.
- **AAD:** the table and column match the stored column (`customers`, `ssn_ct`).
- **Errors:** reveal and lookup errors go through `DbError` and `CryptoError` codes only.
- **Shredding:** a test confirms that after `destroyCustomerKey` the customer reads as destroyed. The `*_bidx` columns are left for Plan 7's retention job, which the plan notes.

### 5.8 Task 13 split into three (Tasks 14–16)
- **Task 14, web foundation:**
  - `packages/platform` and `packages/i18n`;
  - `packages/ui` (shadcn with `-b radix`, Tailwind v4 CSS-first, brand tokens, a local theme hook instead of `next-themes`);
  - `apps/web` skeleton (Vite 8, the router plugin with `autoCodeSplitting`, `defaultPreload: 'intent'`, `defaultPreloadStaleTime: 0`);
  - the size budget script (`build.manifest` + `zlib`);
  - PNG icons through Playwright screenshots;
  - the Biome `navigator` rule.
- **Task 15, auth screens:** login, MFA enroll/verify/recovery, step-up dialog, 30-minute idle lock screen, `beforeLoad` redirects (the guard is UX only; the API enforces).
- **Task 16, app shell:**
  - dealer and location switchers, using `dealers_for_user` through an API route;
  - the plan banner, customers pages (masked, reveal with step-up) and settings pages;
  - E2E and axe (light and dark), and `pnpm size` in CI.
  - Query loaders use `queryClient.query({ …, staleTime: 'static' })`; `ensureQueryData` is deprecated.

### 5.9 Task 17: worker (was Task 14)
- **pg-boss 12:** `import { PgBoss }`, `createQueue` before `send`, handlers take `[job]`.
- **Idempotent handlers:** retries default to 2, so "notify once" is enforced by a unique key on `notifications(dealer_id, kind, subject_id, threshold)`.
- **New `dms_worker` login role:**
  - NOBYPASSRLS;
  - the same tenant table privileges as `dms_app`;
  - EXECUTE on `list_dealer_ids`;
  - DML on schema `pgboss`.
- **Migrations and dealer work:** pg-boss migrations run as `dms_owner` at deploy time (`migrate: false` in the worker). Per-dealer work runs under `withDealer`.
- **Payloads:** ids only, never PII. The `pgboss` tables have no RLS, and that's documented.
- **Compose:** `--full` adds the api, web and worker containers.

### 5.10 Task 18: seed, backup/restore, acceptance (was Task 15)
- **Backup and restore:** `pg_dump` and restore run **as the Postgres superuser inside the container** (`docker compose exec postgres pg_dump -U postgres`). As `dms_owner`, FORCE RLS would make the dump fail. The restore check runs `verifyAuditChain` for every id from `list_dealer_ids`.
- **Seed:** deterministic, using `asOwner` per dealer and `fakePerson`/`fakeVin` seeds.
- **Perf:** `perf:api` is unchanged.

## 6. Owner decisions (2026-12-01)

| Item | Decision |
|---|---|
| `@better-auth/drizzle-adapter` 1.7.29 | **approved** |
| `@better-auth/passkey` 1.7.29 (pulls in `@simplewebauthn/*`) | **approved** |
| Does a passkey count as MFA? | **Yes, if it requires user verification** (biometric or PIN; `userVerification: "required"`). A passkey sign-in sets `mfa_verified_at`. Passkeys without user verification are refused. |
| Public sign-up | **Off** (`emailAndPassword.disableSignUp: true`). Plan 1 users come from the seed script and test helpers; Plan 2 adds invites. E2E tests log in as seeded users. |
| Backup codes | **Stored encrypted** by Better Auth with a dedicated `DMS_AUTH_SECRET` (not hashed, as the old plan said). Recorded in an ADR as a weaker property than hashing. |
| `radix-ui` (unified), `cn`, `tw-animate-css`, `shadcn` (dev) | **approved** |
| `next-themes` | **rejected**; a local theme hook instead |
| `hono-rate-limiter` | **rejected**; our own small limiter |

## 7. Left to the builder
- Exact SQL for the bootstrap functions and grants; names of the new tests beyond those listed here.
- Whether `dms_auth` and `dms_worker` get their own pools, or `dms_worker` reuses the `withDealer` code with its own pool. The design requires separate pools per role.
- Retry and backoff settings per pg-boss queue.
- Which shadcn components to add, within the plan's list.

## 8. Risks
- **Role changes after setup:** new roles (`dms_lister`, `dms_auth`, `dms_worker`) must be created
  in existing dev databases too. `scripts/db-bootstrap.sh` is idempotent, runs as superuser inside
  the container, and is called by `pnpm dev:up`. CI starts from fresh volumes.
- **Untested assumption:** that RLS is bypassed inside a SECURITY DEFINER function owned by a BYPASSRLS role follows from the docs but isn't stated outright, so Task 7 tests it first.
- **Moving targets:** Better Auth versions move fast, so pins are exact and upgrades get a re-test.

## 9. Plan review follow-ups (2026-12-02)

The owner's `/code-review` of plan v6 found ten gaps. All were fixed in the plan:
- **Lister role:**
  - the migration grants and then revokes CREATE on the schema around the ownership change;
  - the role-membership test now matches the design.
- **New login roles:** `dms_auth` and `dms_worker` get CONNECT, schema USAGE and their compose passwords.
- **Auth tables:**
  - the auth migration revokes the default privileges before granting;
  - `requireMfa` is based on `mfa_verified_at` alone, so passkey-only users pass;
  - password lockout is keyed on an HMAC of the email, so unknown emails behave the same;
  - the idle limit is also enforced in `requireSession` with the injected Clock.
- **Scripts:** they share one compose wrapper.
- **Worker:**
  - no default privileges; `checkCatalog` checks the worker's privileges are a subset of the app's;
  - pg-boss schema and queues are created by `dms_owner`, test databases included.
