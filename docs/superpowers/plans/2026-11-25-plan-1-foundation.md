# Plan 1 — Secure Foundation Implementation Plan (v6)

> **v6 (2026-12-01):** Tasks 7–18 were rewritten per `docs/superpowers/specs/2026-12-01-plan-1-revision-design.md` (owner-approved), using `docs/research/Plan 1 library facts 2026.md`. Tasks 1–6 were built to v5 and are unchanged. Corrections to them live in ADRs 0004–0006. A new Task 7 (dealer listing) was inserted and the old Task 13 was split in three, so the old Tasks 7–15 are now 8–18.
>
> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. Use `/plan-next` to pick up the next unchecked task and `/handoff` before ending a session.

**Goal:** Build the foundation every DMS module sits on:
- the monorepo, with Claude Code already configured and branding in one place;
- the local Docker environment;
- a shared kernel (config, clock, money, errors, logging);
- dealer-isolated Postgres with locations;
- field encryption and a tamper-evident audit log;
- signed-license entitlements;
- a hardened API with MFA-enforced login;
- a fast, wrap-ready web shell (EN/ES-ready);
- a worker;
- synthetic seed data and a tested backup/restore.

**Architecture:** pnpm/Turborepo TypeScript monorepo.
- A client-only Vite + React SPA (`apps/web`) talks to a Hono API (`apps/api`). Jobs run in `apps/worker` on pg-boss.
- One Postgres database. The **dealer (legal entity) is the tenant**, isolated by forced row-level security on `dealer_id`.
- Each dealer has one or more **locations**. Location access is enforced in the API layer.
- Sensitive fields are envelope-encrypted (master → dealer → customer keys).
- Device features go through `packages/platform`, so the same SPA can later be wrapped by Tauri for Windows, macOS, Linux and Android.
- Product name, logo and colors live only in `brand/` (the working name **Lotkeep** is a placeholder).

**Tech Stack:** Node 22 LTS, TypeScript (strict), pnpm, Turborepo, Biome, Vitest, Playwright (+ `@axe-core/playwright`), Docker Compose, PostgreSQL 16, MinIO, Drizzle ORM + drizzle-kit, Hono, Zod, Better Auth (twoFactor + passkey), pg-boss, pino, Vite, React 19, TanStack Router + Query, Tailwind CSS v4, shadcn/ui, `uuid` (v7). Built with **Claude Code**.

**Spec:** `docs/superpowers/specs/2026-11-25-open-source-dms-design.md` (v5.2). Read §3, §5.1–§5.4 and §5.7–§5.9 before starting. Background: `docs/research/Open source DMS product outline.md`, `docs/research/California CARS Act SB 766.md`.

**Already in the repo before Task 1** (seeded from the owner's `DMS Software` folder):
- `CLAUDE.md`, `.claude/` (settings, hooks, agents, skills), package-level `CLAUDE.md` files
- `brand/`
- `docs/`

Task 1 **builds around them and must not overwrite them**. Change them only when a task says so.

## Global Constraints

- Node **22 LTS**; TypeScript `"strict": true`, `noUncheckedIndexedAccess: true`, `exactOptionalPropertyTypes: true`; package manager **pnpm** (via corepack); internal package scope **`@dms/*`**; env vars prefixed `DMS_` where they are app settings.
- PostgreSQL **16+**. Every tenant table has `dealer_id uuid NOT NULL`. RLS is **enabled and forced**, with policy predicate exactly `dealer_id = NULLIF(current_setting('app.dealer_id', true), '')::uuid`.
- App DB role `dms_app` is **NOBYPASSRLS** and owns nothing; migrations run as `dms_owner`. `dms_app` has `statement_timeout = 15s` and `idle_in_transaction_session_timeout = 30s`.
- Primary keys are **UUIDv7**. References inside a dealer use composite FKs on `(dealer_id, id)`. Location-scoped tables carry `location_id` with FK `(dealer_id, location_id)`.
- Location access is checked in the API on **every** location-scoped read and write. Dealer-wide roles are `owner` and `auditor`; `fi` and `sales` see only their assigned locations.
- **Money** is integer **cents** (`Cents` branded type), never floats. Percentages are basis points. Rounding is half-up to the cent, in one function (`percentOfCents`).
- **Time:** store `timestamptz` in UTC. Every dealer and location has an IANA `timezone` (default `America/Los_Angeles`). Business dates are computed in the location's zone. Code reads time only through an injected `Clock`, never `Date.now()` directly in domain code.
- **Errors:** every API error is `{ error: <snake_case code>, message?: string, details?: unknown, requestId: string }`. There are no stack traces in responses.
- **Logging:** pino JSON with a request ID. The redaction list covers `ssn, dl, dob, password, token, authorization, cookie, *_ct, secret`. Never log request bodies on PII routes.
- Field encryption is **AES-256-GCM**; AAD = `dealerId|table|column|rowId`; keys go master → dealer → **per-customer**; lookups use an **HMAC-SHA256 blind index** (per-dealer key), never plain SHA-256.
- **MFA is mandatory for every user, with no opt-out** (TOTP or passkey). **Step-up:** PII reveal, data export and license install require a second factor completed in the last 10 minutes. Roles: `owner`, `fi`, `sales`, `auditor`.
- The audit log is append-only and hash-chained; `dms_app` can never UPDATE or DELETE it.
- Entitlements are checked **server-side** from an **Ed25519-signed license key** (public key embedded; no valid key = Community).
  - `core.*` features (all compliance, security, one location, data export) are never gated.
  - The launch promotion is a signed key that grants every `ee.*` feature until its `expiresAt`.
  - The private signing key is **never** in the repo; tests generate a throwaway key pair.
  - There is no env var or flag that unlocks `ee.*`.
- Anything under `packages/ee/` starts with `// SPDX-License-Identifier: LicenseRef-DMS-Commercial`. The capability to create more than one location lives there.
- **Branding:** the product name, logos and colors appear only in `brand/` (plus `docs/`). Code reads them through `@dms/brand`. A hygiene test enforces this.
- **i18n:** every user-facing string goes through `t()` from `@dms/i18n`. English is complete. The Spanish catalog exists and falls back to English per key.
- Outside `packages/platform`, code must not use `navigator`, `window.print`, file-picker or camera APIs directly. This is enforced by Biome `noRestrictedGlobals`, with a `packages/platform` override. No server-side rendering in `apps/web`.
- **Synthetic data only:**
  - No real names, SSNs, licenses, addresses, phones or VINs tied to people anywhere (code, fixtures, seeds, logs, screenshots, commits).
  - Test SSNs start with `000-` or `9`, or are exactly `123-45-6789`.
  - Test VINs come from `fakeVin()`.
  - Never log decrypted PII.
- Repo root is **AGPL-3.0**. `packages/ee/` is under its own commercial license (free use only under a valid license key, including the promotion key). A **CLA is required** for every outside contribution (CLA Assistant Lite). The license and CLA texts are marked **DRAFT** until attorney review.
- **Performance budgets:**
  - initial web JS ≤ **250 KB gzip**;
  - route chunks ≤ 100 KB gzip;
  - API p95 ≤ **150 ms** for list endpoints on the seed data set (local).
  - CI fails if a budget is exceeded.
- **Accessibility:** WCAG 2.1 AA. Playwright E2E runs axe on every page it visits, with zero serious or critical violations.
- **Database roles:**
  - `dms_owner`: migrations;
  - `dms_app`: runtime, NOBYPASSRLS;
  - `dms_lister`: NOLOGIN BYPASSRLS. It owns only the two dealer-listing functions, and its only member is `dms_owner` (SET, not INHERIT);
  - `dms_auth`: Better Auth only, no tenant tables (Task 11);
  - `dms_worker`: background jobs, NOBYPASSRLS, may call `list_dealer_ids` (Task 17).
  - A login session never has BYPASSRLS by default. Only `dms_owner` (migrations) can `SET ROLE dms_lister`, and it never inherits it. Its power is no greater than what it already has as table owner.
- **Auth policy** (owner decisions 2026-12-01):
  - public sign-up is off;
  - a passkey with user verification counts as MFA;
  - "trust this device" is disabled;
  - sessions: 30-minute idle, 12-hour absolute;
  - TOTP and password lockout: 5 failures in 15 minutes lock the account for 15 minutes;
  - backup codes are stored encrypted with `DMS_AUTH_SECRET` (ADR 0007).
- **Migrations:** never number them by hand. Use `pnpm db:generate --name <name>` (or `--custom`) and let drizzle-kit choose the number.
- Lint and format with **Biome**; unit tests with **Vitest**; E2E with **Playwright**. Windows host: work inside **WSL2** with Docker Desktop; commands are bash.

## Approved dependencies

Anything not listed here needs the owner's OK first. Record the reason in an ADR.

- **Runtime:**
  - API and data: `hono`, `@hono/node-server`, `zod`, `drizzle-orm`, `pg` (one Postgres driver, shared with pg-boss), `pg-boss`, `better-auth`, `pino`, `uuid`, `yaml`;
  - web: `react`, `react-dom`, `@tanstack/react-router`, `@tanstack/react-query`, `react-hook-form`, `@hookform/resolvers`;
  - shadcn/ui's own deps: `@radix-ui/*`, `class-variance-authority`, `clsx`, `tailwind-merge`, `lucide-react`, `sonner`.
- **Dev:**
  - language and build: `typescript`, `@types/node`, `@types/pg`, `turbo`, `tsx`, `vite`, `@vitejs/plugin-react`, `tailwindcss`, `@tailwindcss/vite`, `@tanstack/router-plugin`;
  - quality: `@biomejs/biome`, `vitest`, `@vitest/coverage-v8`, `@playwright/test`, `@axe-core/playwright`;
  - database: `drizzle-kit`.
- **Tools outside npm** (installed by the owner, Part A of the starter prompt): Node 22, pnpm via corepack, Docker Desktop, `gh`, and `gitleaks` **≥ 8.19** from the GitHub release binary. Ubuntu's apt package is older and lacks `gitleaks git`.
- **Added in v6** (owner approval, 2026-12-01). Exact pins are in each task:
  - runtime: `@better-auth/drizzle-adapter`, `@better-auth/passkey` (and its `@simplewebauthn/*` dependencies), `radix-ui` (the unified package used by current shadcn; replaces `@radix-ui/*`), `cn` (replaces `clsx` + `tailwind-merge`);
  - dev: `tw-animate-css`, `shadcn` (CLI and `shadcn/tailwind.css`).
- **Rejected in v6:** `next-themes` (use the local `useTheme` hook) and `hono-rate-limiter` (use our own limiter).
- **Not allowed:** image libraries (`sharp` etc.), `size-limit`, lodash, moment, any ORM or auth library besides the above. PNG icons are rendered with Playwright (already approved) and bundle size is measured with Node's `zlib`.

## Definition of Done (every task)

1. The tests named in the task exist, failed before the implementation, and pass now.
2. `pnpm verify` is green (`lint && typecheck && test`, plus `test:e2e` when `apps/web` changed).
3. Every new tenant table is registered in the leak suite. Every new route has Zod input, `requireMfa`, a role guard, location scoping where needed, and an audit event for writes.
4. The `security-reviewer` subagent ran on tasks touching tenancy, auth, crypto, licensing or PII, and its findings are fixed or recorded in an ADR.
5. The plan checkbox is ticked and there is one commit with the given message. Any open decision has an ADR in `docs/adr/`.
6. `checkCatalog` is green: every new table is registered, with one canonical policy, no views, no extra grants, and no unlisted SECURITY DEFINER functions.
7. **The owner has reviewed the diff and said to commit.** Then: one PR, squash-merged after the owner approves the merge.

## Stop and ask the owner when

- a rule value (fee, deadline, legal text) conflicts with the spec or research;
- a dependency outside the Approved dependencies list seems necessary;
- a test can only pass by weakening a Global Constraint;
- something needs real-world data, accounts or money (domains, GitHub org, signing keys).

## Testing setup (applies to all DB tests)

- Each package's `vitest.config.ts` uses `dbTestConfig("<prefix>")` from `@dms/db/testing/vitest`. Vitest `globalSetup` migrates a template database, `dms_test_<prefix>_template`, once, and each worker clones it to `dms_test_<prefix>_<n>`. Packages never share or drop each other's databases.
- Helpers in `packages/db/test/helpers/`: `seedDealer()`, `seedLocation()`, `seedUser(role, locations)`, `asApp()`, `asOwner()`. Every test seeds what it needs; there are no shared fixtures across files.
- Tests use `FixedClock` from `@dms/core`.
- The worker's app pool has **one** connection, so every test reuses a connection after a transaction. Concurrency tests use `openAppDb()` / `inDealer()` for a second connection and release open transactions in `finally`.
- `@dms/db/testing` is for tests only: it throws outside Vitest, and a repo-hygiene test checks this.

## Lessons from Tasks 1–6 (apply to every remaining task)

1. **FORCE RLS applies to the table owner too.** Seed with `asOwner(dealerId, …)`. Anything that needs every dealer uses the lister functions (Task 7), never a bypass (ADR 0005).
2. **Errors and logs never carry values.**
   - Database failures surface as `DbError` (SQLSTATE plus names only).
   - Crypto failures surface as `CryptoError` codes.
   - Redaction works on key names, so PII never goes into a message string (ADRs 0005 and 0006, `packages/core/CLAUDE.md`).
3. **Every table is registered and checked.** `registerTenantTable` / `registerLocationTable` cover tenant tables, and `GLOBAL_TABLES` with exact per-role privileges covers the rest. The leak suite is privilege-aware, so append-only tables pass, and its RLS checks require `DbError.rlsViolation` (Task 5).
4. **Guards live in the database** (CHECK constraints and triggers with their own SQLSTATE `DMSxx`). App code is the second line of defense.
5. **Use advisory locks, not hope, wherever two transactions can race on the same subject** (shredding, audit appends).
6. **Use the injected `Clock` for every stored time** that a rule depends on.
7. **Check every library's current docs first.** Research on 2026-12-01 found deprecated APIs and changed defaults in Better Auth, Query and shadcn.
8. **Reviews find real bugs.** Run the security review on every task that touches tenancy, auth, crypto, licensing or PII, and give the owner time to `/code-review` before committing.

## Review Focus

1. **Pooled connection reused after a transaction:** `app.dealer_id` reads back as `''`. Queries must return zero rows, never all rows. Pinned in Task 4 (`empty dealer setting returns no rows`).
2. **Staff assigned to location A request a location-B record by ID** (or send `X-Location-Id: B`): they must get 404/403, never the record. Pinned in Task 10 (`sales at A cannot read B by id`).
3. **A user in two dealers switches dealer between requests:** the second request must not see the first dealer's data. Pinned in Task 9 (`dealer switch does not leak`).
4. **Calling the API directly without completing MFA:** every non-auth route returns 403 `mfa_required`. Pinned in Task 11 (`api rejects non-MFA session`).
5. **Ciphertext copied between rows or customers:** decrypt must fail and never return another person's data. Pinned in Task 6 (`AAD mismatch throws`).
6. **Forged or edited license key:** it must resolve to Community, never Pro. Pinned in Task 12 (`tampered payload fails`).
7. **PII in logs:** a request carrying an SSN must not write it to any log line. Pinned in Task 3 (`logger redacts pii keys`) and Task 13 (`create customer logs no ssn`).
8. **The app role tries to enumerate every dealer:** it must be refused, because only the worker may list dealers. Pinned in Task 7 (`app cannot list all dealers`).
9. **A browser asks to "trust this device" to skip TOTP later:** refused, since MFA is mandatory on every sign-in. Pinned in Task 11 (`trust-device cannot skip MFA`).
10. **A backup taken as a non-superuser silently misses dealers:** the backup must contain every dealer's rows. Pinned in Task 18 (`backup runs as a role that sees every dealer`).

`scripts/test/review-focus.test.ts` (Task 18) checks that every pinned test name above exists in the test suite.

## Task order and dependencies

1 → … → 6 (done) → 7 → 8 → 9 → 10 → 11 → 12 → 13 → 14 → 15 → 16 → 17 → 18.
- Task 6.1 (hardening) comes first. Its `tenantRlsSql` grants and `privilegeMismatches` are used by every later migration.
- Task 7 must come before 11 and 16 (`dealersForUser`) and 17 (`listDealerIds`).
- Task 14 depends only on Tasks 1–3, so it may run before or alongside 9–13.
- Tasks 15–16 need 11–14.

---

### Task 1: Monorepo scaffold, licensing, CI, brand package and Claude Code wiring

**Files:**
- Verify (already present, do not overwrite): `CLAUDE.md`, `.claude/**`, `apps/*/CLAUDE.md`, `packages/*/CLAUDE.md`, `brand/**`, `docs/**`
- Create root config: `package.json` (scripts below), `pnpm-workspace.yaml`, `turbo.json`, `tsconfig.base.json`, `biome.json`, `.gitignore` (adds `.env`, `.env.*` except `.env.example`, `backups/`, `CLAUDE.local.md`, `.claude/settings.local.json`), `.nvmrc` (`22`), `.editorconfig`, `.gitattributes` (`* text=auto eol=lf`)
- Create legal and community files: `LICENSE` (AGPL-3.0), `packages/ee/LICENSE` (DRAFT commercial: production use requires a valid license key; the free launch-promotion key is a valid key until its published expiry; the end is announced ≥ 90 days ahead), `CLA.md` (DRAFT individual + entity CLA granting the maintainer the right to relicense contributions), `README.md` (header rendered from `brand/`), `SECURITY.md` (private vulnerability reporting via GitHub Security Advisories), `CONTRIBUTING.md` (CLA, synthetic-data rule, conventional commits), `CODE_OF_CONDUCT.md`, `NOTICE-NOT-LEGAL-ADVICE.md`, `TRADEMARKS.md` (placeholder: the name is not final)
- Create CI and GitHub files: `.github/workflows/ci.yml` (install with frozen lockfile → lint → typecheck → test → build; the size budget step is added in Task 13; CodeQL; gitleaks run from a pinned release binary (≥ 8.19; pin the same version the owner installed and record it in ADR 0001), `gitleaks git --redact`; `pnpm audit --prod --audit-level high`), `.github/workflows/cla.yml` (CLA Assistant Lite; signatures in the `cla-signatures` branch), `.github/dependabot.yml`, `.github/pull_request_template.md` (checklist = Definition of Done), `.github/ISSUE_TEMPLATE/{bug,feature}.yml`
- Create `.gitleaks.toml` (default rules + allowlist for `brand/assets/*.svg` and `**/test/fixtures/**`)
- Create `scripts/git-hooks/pre-commit` (biome on staged files + `gitleaks git --staged --redact`; if gitleaks is missing it stops with an install hint, never silently skips)
- Create `scripts/setup.sh` (checks node 22, pnpm, docker, gh, and gitleaks ≥ 8.19 with an install hint if it's older; runs `git config core.hooksPath scripts/git-hooks`). `.env` generation is added in Task 2, when `.env.example` exists.
- Create `packages/brand/`:
  - `src/index.ts` exports a typed `brand` from `brand/brand.json`, validated by Zod;
  - `scripts/sync.ts` (run with `tsx`) generates `apps/web/public/{favicon.svg,manifest.webmanifest}` (manifest icons point to the SVG, `sizes: "any"`) and `packages/ui/src/brand.css` with CSS variables `--brand-primary`, …;
  - PNG icons are added in Task 13;
  - `packages/brand/test/brand.test.ts`.
- Create `packages/core/src/index.ts`, `packages/core/test/smoke.test.ts`, `scripts/test/repo-hygiene.test.ts`
- Create `docs/adr/0000-template.md`, `0001-stack-and-tenancy.md`, `0002-locations-and-entitlements.md`, `0003-branding-placeholder.md`

**Interfaces:**
- Produces root scripts used by every later task: `pnpm build | test | test:slow | test:e2e | lint | typecheck | verify | brand:sync`.
  - `test` runs `*.test.ts` but excludes `*.slow.test.ts`; `test:slow` runs only `*.slow.test.ts`; `test:e2e` is a no-op until Task 13.
  - `pnpm size` is added in Task 13 and `pnpm perf:api` in Task 15.
- Produces `import { brand } from "@dms/brand"` → `{ name, shortName, slug, tagline, colors, logo, github }`.

- [x] **Step 1: Write failing tests**
```ts
// packages/core/test/smoke.test.ts
it("exports product id", () => { expect(PRODUCT.id).toBe("dms"); });
// packages/brand/test/brand.test.ts
it("brand.json validates", () => { expect(() => loadBrand()).not.toThrow(); });
it("rejects a bad color", () => { expect(() => parseBrand({ ...raw, colors: { ...raw.colors, primary: "teal" } })).toThrow(); });
// scripts/test/repo-hygiene.test.ts
it("CLAUDE.md exists and is under 200 lines", () => { expect(lines("CLAUDE.md")).toBeLessThanOrEqual(200); });
it("claude settings deny reading .env files", () => { expect(settings().permissions.deny).toContain("Read(./.env*)"); });
it("CLA workflow and CLA.md exist", () => { expect(exists("CLA.md") && exists(".github/workflows/cla.yml")).toBe(true); });
it("every file under packages/ee/src has the commercial license header", () => { for (const f of eeSources()) expect(read(f).startsWith("// SPDX-License-Identifier: LicenseRef-DMS-Commercial")).toBe(true); });
it("brand name appears only in brand/ and docs/", () => { expect(filesContaining(brandName(), { caseSensitive: true, exclude: ["brand/**", "docs/**", "README.md", "TRADEMARKS.md", "**/*.svg", "apps/web/public/**" /* generated by brand:sync */] })).toEqual([]); });
// The check matches brand.name exactly and case-sensitively. The lowercase slug may appear in repo URLs, but prefer relative links (e.g. SECURITY.md → ../../security/advisories/new) and `${{ github.repository }}` in workflows so a rename needs no edits there.
it("every project skill exists with matching name", () => { for (const c of ["new-tenant-table","new-api-route","new-rule","plan-next","handoff","verify"]) { expect(exists(`.claude/skills/${c}/SKILL.md`)).toBe(true); expect(frontmatter(`.claude/skills/${c}/SKILL.md`).name).toBe(c); } });
it("no legacy .claude/commands folder", () => { expect(exists(".claude/commands")).toBe(false); });
it("no .env file is tracked", () => { expect(gitTracked(".env*").filter((f) => f !== ".env.example")).toEqual([]); });
it("brand SVGs carry no embedded metadata", () => { for (const f of glob("brand/assets/*.svg")) { expect(read(f)).not.toMatch(/<metadata|c2pa/i); } expect(size("brand/assets/logo-mark.svg")).toBeLessThan(2048); });
```
- [x] **Step 2: Run** `pnpm test`. Expected: FAIL.
- [x] **Step 3: Implement** the files above. Make sure the Claude Code hooks in `.claude/hooks/` (already present) work once `package.json` exists. Run `pnpm brand:sync` once and commit the generated files.
- [x] **Step 4: Run** `pnpm verify`. Expected: PASS **locally**.
  - **Do not create the GitHub repo or push yet.** Ask the owner (starter prompt, "GitHub").
  - After he approves: `gh repo create … --public --source . --push`, then confirm CI (lint, typecheck, test, CodeQL, gitleaks) is green.
  - Until then, CI is verified by running the same commands locally.
- [x] **Step 5: Commit** `git commit -m "chore: monorepo, licenses, CI, brand package and Claude Code wiring"`

### Task 2: Local Docker environment and database roles

**Files:**
- Create: `docker/compose.dev.yml`, `docker/postgres/init/01-roles.sql`, `docker/minio/init.sh` (bucket `dms-records` with object lock, versioning on), `.env.example`
- Create: `packages/db/package.json`, `packages/db/test/roles.test.ts`, `packages/db/test/helpers/sql.ts`. The helper is a tiny tagged-template wrapper over a `pg` Pool: `appSql` / `ownerSql` turn `` sql`… ${v}` `` into `pool.query(text with $1…, values)` and return `rows`. It is used only in tests; app code uses Drizzle.
- Modify: `scripts/setup.sh`: if `.env` is missing, copy `.env.example` → `.env` and fill `MASTER_KEY` and the DB/S3 passwords with fresh random values (`openssl rand -base64 32`). It never overwrites an existing `.env`.
- Notes on `docker/compose.dev.yml`:
  - `postgres:16.6-alpine` and `minio` pinned to a dated release;
  - healthchecks;
  - ports bound to `127.0.0.1` only;
  - named volumes.

**Interfaces:**
- Produces env:
  - `DATABASE_URL_OWNER`, `DATABASE_URL_APP`
  - `S3_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`
  - `MASTER_KEY` (base64, 32 bytes)
  - `LICENSE_PUBLIC_KEY_PATH` (default `packages/entitlements/keys/public.pem`)
  - `DMS_WEB_ORIGIN` (default `http://localhost:5173`)
  - `DMS_LOG_LEVEL`
- Produces scripts: `pnpm dev:up`, `pnpm dev:down`, `pnpm dev:reset` (drops volumes after a confirmation prompt), `pnpm db:migrate`, `pnpm db:studio`.

- [x] **Step 1: Write failing tests**
```ts
it("app role cannot bypass RLS", async () => {
  const r = await appSql`select rolbypassrls, rolsuper from pg_roles where rolname = current_user`;
  expect(r[0]).toEqual({ rolbypassrls: false, rolsuper: false });
});
it("app role has statement timeout", async () => { expect((await appSql`show statement_timeout`)[0].statement_timeout).toBe("15s"); });
it("postgres is not exposed beyond localhost", () => { expect(composePorts("postgres").every((p) => p.startsWith("127.0.0.1:"))).toBe(true); });
```
- [x] **Step 2: Run** `pnpm --filter @dms/db test`. Expected: FAIL (no database).
- [x] **Step 3: Implement** the roles:
  - `dms_owner` owns schema `app`;
  - `dms_app NOSUPERUSER NOBYPASSRLS NOCREATEDB`, with default `SELECT, INSERT, UPDATE, DELETE` on future tables and the timeouts above;
  - `REVOKE ALL ON SCHEMA public FROM PUBLIC`.

  `.env.example` holds placeholders only; `scripts/setup.sh` fills real random values into `.env`.
- [x] **Step 4: Run** `pnpm dev:up && pnpm --filter @dms/db test`. Expected: PASS.
- [x] **Step 5: Commit** `git commit -m "chore: docker dev env with owner/app db roles"`

### Task 3: Shared kernel: config, clock, money, errors, logging

**Files:**
- Create: `packages/config/src/index.ts` (Zod env schema; `loadConfig()` fails fast with a list of missing or invalid keys, never printing values), `packages/config/test/config.test.ts`
- Create: `packages/core/src/{clock,money,errors,ids,log,index}.ts`, `packages/core/test/{clock,money,errors,log}.test.ts`
- Create: `packages/core/src/fake.ts` (`fakeVin()` with a valid check digit and `"FAKE"` in positions 12–15; `fakePerson()` from a small built-in list of obviously fictional names)

**Interfaces:**
- Produces:
  - `interface Clock { now(): Date }`, `SystemClock`, `FixedClock(at: string)` with `.advance(ms)`.
  - `type Cents = number & { __brand: "Cents" }`; `cents(n: number): Cents` (throws on non-integer); `dollarsToCents("1,234.56")`; `formatUSD(c: Cents, locale: "en" | "es")`; `percentOfCents(c: Cents, basisPoints: number): Cents` (half-up); `clampCents(c, min, max)`.
  - `class AppError extends Error { code: string; status: 400|401|402|403|404|409|413|422|429|500; details?: unknown }`, with helpers `notFound()`, `forbidden(code)`, `conflict(code)`, `invalid(details)`.
  - `isSensitiveKey(key: string): boolean`:
    - splits the key into words (camelCase, `_`, `-`) and lowercases them;
    - true if any word is one of `ssn, dl, dob, password, passwd, token, secret, cookie, authorization`, or the key ends with `_ct`, `Ct` or `_bidx`;
    - so `deadline` and `middleName` are allowed, and `dlNumber`, `ssn_ct` and `accessToken` are blocked.
  - `redactDeep(value, depth = 6)`: copies the object and replaces values under sensitive keys with `"[redacted]"`.
  - `createLogger(config)` → pino logger:
    - pino `redact` covers fixed paths (`req.headers.authorization`, `req.headers.cookie`);
    - `formatters.log` applies `redactDeep`, because pino's `redact` paths can't match key suffixes like `*_ct`.
  - `newId()` (UUIDv7) moves here from `packages/db`.

- [x] **Step 1: Write failing tests**: `config rejects MASTER_KEY of wrong length`; `config error lists keys without values`; `FixedClock advances`; `percentOfCents rounds half-up (150 bp of 1333333 → 20000)`; `cents rejects 1.5`; `dollarsToCents parses commas`; `formatUSD es uses es-US format`; `logger redacts pii keys` (log `{ ssn: "123-45-6789", nested: { dl_ct: "x" } }` → output contains neither); `isSensitiveKey allows deadline and middleName`; `isSensitiveKey blocks ssn, dlNumber, dob, ssn_ct, accessToken`; `fakeVin passes check digit and contains FAKE`.
- [x] **Step 2: Run** `pnpm --filter @dms/core --filter @dms/config test`. Expected: FAIL.
- [x] **Step 3: Implement**. No dependencies besides `zod`, `pino` and `uuid`.
- [x] **Step 4: Run**. Expected: PASS.
- [x] **Step 5: Commit** `git commit -m "feat(core): config, clock, money, errors, logging and fakes"`

### Task 4: Dealers, locations, memberships with forced RLS

**Files:**
- Create: `packages/db/src/schema/tenancy.ts`, `packages/db/src/tenant.ts`, `packages/db/drizzle.config.ts`, `packages/db/migrations/0001_tenancy.sql`, `packages/db/test/rls-leak.test.ts`, `packages/db/test/helpers/{seed,db,global-setup}.ts`

**Interfaces:**
- Produces:
  - `type Role = "owner" | "fi" | "sales" | "auditor"`.
  - `withDealer<T>(dealerId: string, fn: (tx: AppTx) => Promise<T>): Promise<T>`: an app-role transaction with `set_config('app.dealer_id', $1, true)`. It rejects non-UUID input before touching the DB.
  - `tenantRlsSql(table: string, column = "dealer_id"): string`: ENABLE + FORCE RLS and the policy (USING + WITH CHECK).
  - Tables:
    - `dealers(id, legal_name, entity_number, timezone default 'America/Los_Angeles', created_at)` (RLS on `id`);
    - `users(id, email unique citext, created_at)` (global);
    - `locations(dealer_id, id, name, kind enum('main','branch'), address_line1, suite_raw, suite_normalized, city, state char(2), zip, timezone, created_at)` PK `(dealer_id, id)`;
    - `memberships(dealer_id, id, user_id, role, disabled_at null)` PK `(dealer_id, id)`, unique `(dealer_id, user_id)`;
    - `membership_locations(dealer_id, membership_id, location_id)` PK `(dealer_id, membership_id, location_id)`.
  - `normalizeSuite(raw: string): string`: `"OFC 4"`, `"#4"`, `"Ste 4"`, `"Suite 4"`, `"Unit 4"` → `"4"`.
- Migration workflow: edit Drizzle schema → `pnpm db:generate` → append the `tenantRlsSql(...)` output to the generated SQL → `pnpm db:migrate`. CI runs `drizzle-kit check` (no drift).

- [x] **Step 1: Write failing tests** (seed dealers A and B with one location and one membership each, as owner)
```ts
it("dealer A sees only A locations", async () => {
  const rows = await withDealer(A, (tx) => tx.select().from(locations));
  expect(rows.map((r) => r.dealerId)).toEqual([A]);
});
it("empty dealer setting returns no rows", async () => {
  await withDealer(A, async () => {});
  expect(await appDb.select().from(locations)).toEqual([]);
});
it("cannot insert a row for another dealer", async () => {
  await expect(withDealer(A, (tx) => tx.insert(locations).values({ dealerId: B, id: newId(), name: "X", kind: "branch" /* … */ })))
    .rejects.toThrow(/row-level security/);
});
it("withDealer rejects a non-uuid", async () => { await expect(withDealer("' or 1=1 --", async () => {})).rejects.toThrow(); });
it("suite variants normalize equal", () => {
  expect(new Set(["OFC 4", "#4", "Ste 4", "Suite 4", "Unit 4"].map(normalizeSuite))).toEqual(new Set(["4"]));
});
```
- [x] **Step 2: Run** `pnpm --filter @dms/db test rls-leak`. Expected: FAIL.
- [x] **Step 3: Implement** the schema, the migration (as `dms_owner`), `tenantRlsSql`, `withDealer` (app pool) and `normalizeSuite`, plus the per-worker test databases (see Testing setup).
- [x] **Step 4: Run**. Expected: PASS.
- [x] **Step 5: Commit** `git commit -m "feat(db): dealers, locations, memberships with forced RLS"`

### Task 5: Automatic dealer and location leak suites

**Files:**
- Create: `packages/db/src/registry.ts`, `packages/db/test/leak-suite.test.ts`

**Interfaces:**
- Produces:
  - `registerTenantTable(table: PgTable, sample: (dealerId: string, locationId: string) => Record<string, unknown>): void`;
  - `registerLocationTable(table: PgTable, sample: …): void` (also registers it as a tenant table);
  - `listLocationTables(): PgTable[]` (used by Task 9's API location suite).

- [x] **Step 1: Write failing test.** For every registered table:
  - rows for A and B are inserted as owner;
  - under `withDealer(A)`, select returns only A, and an update or delete targeting B affects 0 rows.

  Catalog checks:
  - every table in schema `app` with a `dealer_id` column has `relrowsecurity` and `relforcerowsecurity` true;
  - every table with a `location_id` column is registered via `registerLocationTable`;
  - every table in `app` is either registered or listed in `GLOBAL_TABLES` (currently `users` and auth tables).
- [x] **Step 2: Run**. Expected: FAIL.
- [x] **Step 3: Implement**, and register `locations`, `memberships` and `membership_locations`.
- [x] **Step 4: Run**. Expected: PASS.
- [x] **Step 5: Commit** `git commit -m "test(db): automatic dealer and location leak suites"`

### Task 6: Field encryption and blind index (`packages/crypto`)

**Files:**
- Create: `packages/crypto/src/{keys,field,blind-index,index}.ts`, `packages/crypto/test/{field,blind-index,keys}.test.ts`, `packages/db/src/schema/keys.ts` (`data_keys(dealer_id, id, scope enum('dealer','customer','blind-index'), subject_id, key_version int, wrapped_key bytea, created_at, destroyed_at timestamptz null)`), migration `0002_keys.sql`

**Interfaces:**
- Produces:
  - `interface KeyProvider { wrap(k: Uint8Array): Promise<Uint8Array>; unwrap(w: Uint8Array): Promise<Uint8Array> }`; `EnvKeyProvider` (`MASTER_KEY`).
  - `getOrCreateCustomerKey(tx: AppTx, dealerId: string, customerId: string): Promise<Uint8Array>`; `destroyCustomerKey(tx, dealerId, customerId): Promise<void>`.
  - `type FieldAad = { dealerId: string; table: string; column: string; rowId: string }`.
  - `encryptField(key, plaintext: string, aad: FieldAad): string` (`v1.<iv>.<ct>.<tag>` base64url); `decryptField(key, ct: string, aad: FieldAad): string`.
  - `const Destroyed: unique symbol`; `readField(tx: AppTx, ctx: { dealerId: string; customerId: string }, ct: string, aad: FieldAad): Promise<string | typeof Destroyed>`.
  - `blindIndex(key: Uint8Array, value: string): string` (HMAC-SHA256 hex; strips spaces and dashes, uppercases).
  - `rotateMasterKey(oldProvider, newProvider)` (rewraps dealer keys only; data is untouched).

- [x] **Step 1: Write failing tests**: `round-trips`; `AAD mismatch throws` (rowId changed); `same plaintext encrypts differently`; `tampered tag throws`; `shredded key decrypts to Destroyed`; `blind index stable per dealer ("123-45-6789" == "123 45 6789") and differs across dealers`; `master key rotation keeps data readable`; `key bytes are zeroed after use where possible`.
- [x] **Step 2: Run** `pnpm --filter @dms/crypto test`. Expected: FAIL.
- [x] **Step 3: Implement** with Node `crypto` `aes-256-gcm` and a 12-byte random IV. The dealer key is wrapped by the master key; customer and blind-index keys are wrapped by the dealer key. Register `data_keys` in the leak suite.
- [x] **Step 4: Run**. Expected: PASS; coverage for `packages/crypto` ≥ 95%.
- [x] **Step 5: Commit** `git commit -m "feat(crypto): envelope field encryption, per-customer keys, blind index"`

### Task 6.1: Hardening of Tasks 1–6 (owner request, 2026-12-02)

A review of the finished tasks against what Tasks 1–6 and the research taught. It is numbered 6.1 so later task numbers stay the same.

**Files:**
- Modify:
  - `docker/compose.dev.yml`: `postgres:16.16-alpine@sha256:f2f98726820d0342055351c6e9d36e705f5bfffb3dd53ff556325114b08afb6d`, replacing 16.6. That is a minor upgrade with the same data format;
  - `docker/postgres/init/01-roles.sql`: drop the default table and sequence grants to `dms_app`;
  - `packages/db/src/{registry,catalog,rls,tenant-tables}.ts`;
  - `pnpm-workspace.yaml`: `overrides` to move `@esbuild-kit/core-utils`' esbuild to a patched release (≥ 0.25);
  - `package.json`: `packageManager: pnpm@12.25.1`, and ADR 0001's version table;
  - `README.md`: the quick start (`scripts/setup.sh` → `pnpm dev:up` → `pnpm db:migrate` → `pnpm verify`);
  - `packages/db/package.json` and `packages/db/vitest.config.ts`: a coverage floor (lines/functions ≥ 90%).
- Create:
  - a migration from `pnpm db:generate --custom --name least_privilege`. It contains `ALTER DEFAULT PRIVILEGES FOR ROLE dms_owner IN SCHEMA app REVOKE SELECT, INSERT, UPDATE, DELETE ON TABLES FROM dms_app` (and the same for sequences). Existing explicit grants stay;
  - tests in `scripts/test/repo-hygiene.test.ts`, `packages/db/test/leak-suite.test.ts` and `packages/db/test/roles.test.ts`.

**Interfaces:**
- Produces:
  - `type TablePrivilege = "SELECT" | "INSERT" | "UPDATE" | "DELETE"`;
  - `registerTenantTable(table, sample, opts: { app: TablePrivilege[] })` and `registerLocationTable(…)`. `app` is **required**, so least privilege is never implicit. `ALL_TABLE_PRIVILEGES` is the explicit full set; `data_keys` declares `["SELECT", "INSERT", "UPDATE"]`;
  - `ROOT_TABLE_PRIVILEGES` for `dealers`;
  - `tenantRlsSql(table, column?, opts?: { grants?: Partial<Record<"dms_app" | "dms_worker", TablePrivilege[]>> })`, which emits explicit GRANTs after the policy;
  - `checkCatalog(…).privilegeMismatches`. For every relation in `app`, `dms_app`'s actual privileges must **equal** what was declared:
    - it checks the role by name, whatever role the session runs as;
    - it covers all seven table privileges (including TRUNCATE, REFERENCES and TRIGGER), column-level grants, PUBLIC grants and memberships;
    - undeclared relations (sequences and views included) and declared relations that are missing are reported too;
  - `log` and `logger` are the only log path in `packages/*/src` and `apps/*/src`. A hygiene test bans `console.*` there.

- [x] **Step 1: Write the failing tests:**
  - `postgres image is 16.16 or later and every image is pinned by digest` (hygiene);
  - `log calls never format values into the message` (hygiene: no template literal or `%s`/`%o` as the first argument of `log.*`/`logger.*`/`console.*` outside tests);
  - `app role gets no privileges on a new table by default` (catalog self-test on the migrated template);
  - `app privileges equal each table's declaration` (`privilegeMismatches` empty);
  - `catalog flags a privilege the table did not declare` (self-test);
  - `catalog flags truncate, column-level and undeclared-relation grants` (self-test, run from an owner session);
  - `library and app source never use console` (hygiene);
  - the dependency audit runs in CI over all dependencies (`pnpm audit --audit-level moderate`), not just production ones. It's a CI step rather than a unit test, so tests never need the network.
- [x] **Step 2: Run** `pnpm verify`. Expected: FAIL.
- [x] **Step 3: Implement** the files above; run `pnpm dev:up` (it pulls the new image) and `pnpm db:migrate`.
- [x] **Step 4: Run** `pnpm verify && pnpm --filter @dms/db db:check`. Expected: PASS. Run the security review.
- [x] **Step 5:** Owner review, then commit `git commit -m "chore: harden tasks 1-6 (postgres 16.16, least-privilege grants, audit, log hygiene)"`.

### Task 7: Dealer listing under forced RLS (lister role)

**Files:**
- Create: `docker/postgres/init/02-roles.sql`. It must be **idempotent** (`DO $$ … IF NOT EXISTS … $$`) and creates `dms_lister NOLOGIN NOINHERIT BYPASSRLS`, then runs `GRANT dms_lister TO dms_owner WITH INHERIT FALSE, SET TRUE`. Tasks 11 and 17 add their login roles here. Each one gets `GRANT CONNECT ON DATABASE dms`, and its password comes from `\getenv`. Its env var is added to the `postgres` service in `docker/compose.dev.yml`, and `02-roles.sql` stops with a clear error if the variable is unset.
- Create: `scripts/lib/compose.sh`. It holds the `compose()` wrapper (`docker compose --env-file "$ROOT/.env" -f docker/compose.dev.yml …`), moved out of `scripts/dev.sh` so every script uses the repo's compose file. Then create `scripts/db-bootstrap.sh`, which runs `compose exec -T postgres psql -v ON_ERROR_STOP=1 -U postgres -d dms -f /docker-entrypoint-initdb.d/02-roles.sql` and never prints secrets. Modify `scripts/dev.sh` so `up` calls it after Postgres is healthy.
- Create a migration with `pnpm db:generate --custom --name dealer_listing`. It contains:
  - `GRANT USAGE ON SCHEMA app` and `GRANT SELECT ON app.dealers, app.memberships` to `dms_lister`;
  - the functions `app.list_dealer_ids() RETURNS SETOF uuid` and `app.dealers_for_user(p_user uuid) RETURNS TABLE(dealer_id uuid, membership_id uuid, role app.membership_role)` (active memberships only). Both are `LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, pg_temp`;
  - `GRANT CREATE ON SCHEMA app TO dms_lister`, then `ALTER FUNCTION … OWNER TO dms_lister`, then `REVOKE CREATE ON SCHEMA app FROM dms_lister`. Postgres requires the new owner to have CREATE on the schema when ownership changes, and ownership persists after the revoke;
  - `REVOKE EXECUTE … FROM PUBLIC`;
  - `GRANT EXECUTE ON FUNCTION app.dealers_for_user TO dms_app`. `list_dealer_ids` gets no grant here; Task 17 grants it to `dms_worker`.
- Create `packages/db/src/dealers.ts`. Modify `packages/db/src/catalog.ts`, `packages/db/src/index.ts`, and `packages/db/test/helpers/global-setup.ts`; the last one must fail with a clear message if `dms_lister` is missing ("run scripts/db-bootstrap.sh").
- Test: `packages/db/test/dealer-listing.test.ts`.

**Interfaces:**
- Consumes: `getAppDb` (internal), `isUuid`, `DbError`.
- Produces:
  - `dealersForUser(userId: string): Promise<{ dealerId: string; membershipId: string; role: Role }[]>`. It calls `app.dealers_for_user` on the app pool, outside `withDealer`, and rejects non-UUID ids before any SQL. The only caller is a handler holding a verified session's user id.
  - `SECURITY_DEFINER_ALLOWLIST = { "list_dealer_ids()": [], "dealers_for_user(uuid)": ["dms_app"] }`. It is keyed by exact signature, so overloads are caught, and lists who may EXECUTE besides the owner.
  - `checkCatalog` reports:
    - `definerProblems`:
      - an allowlisted function that is missing, not owned by `dms_lister`, lacks the pinned `search_path`, or is executable by anyone other than its listed roles;
      - any `dms_lister` member other than `dms_owner` (no INHERIT, no ADMIN), or any member of `dms_owner`;
      - `dms_lister` owning or reading anything beyond its two functions and SELECT on `dealers`/`memberships`;
    - members of any role allowed to EXECUTE a definer function (they could call it too).

- [x] **Step 1: Write the failing tests:**
  - `app cannot list all dealers`: `select app.list_dealer_ids()` as `dms_app` rejects with 42501.
  - `dealers_for_user returns only that user's active memberships`: a user in A and B, disabled in B, gets `[A]`.
  - `lister functions return no row data`: the result columns are exactly `dealer_id`, `membership_id` and `role`.
  - `public cannot execute lister functions`: `has_function_privilege('public', …, 'EXECUTE')` is false.
  - `dms_lister cannot log in and its only member is dms_owner without INHERIT`.
  - `catalog rejects a definer function without pinned search_path`: a self-test with a probe function.
  - `dealersForUser rejects a non-uuid`.
- [x] **Step 2: Run** `pnpm --filter @dms/db test dealer-listing`. Expected: FAIL.
- [x] **Step 3: Implement** the files above; run `scripts/db-bootstrap.sh` and `pnpm db:migrate`.
- [x] **Step 4: Run** `pnpm verify`. Expected: PASS.
- [x] **Step 5:** Summarize the diff for the owner and **wait for approval**, then commit `git commit -m "feat(db): dealer listing functions under forced RLS"`.

### Task 8: Hash-chained audit log

**Files:**
- Create:
  - `packages/db/src/schema/audit.ts`: `audit_events(dealer_id, id, seq bigint, at, actor_user_id, location_id null, request_id, action, target, meta jsonb, prev_hash, hash)`, unique `(dealer_id, seq)`;
  - a migration from `pnpm db:generate --name audit`, with `tenantRlsSql("audit_events")` appended, plus `REVOKE UPDATE, DELETE, TRUNCATE ON app.audit_events FROM dms_app` and a trigger that raises `DMS02` on UPDATE or DELETE;
  - `packages/db/src/audit.ts` and `packages/db/test/audit.test.ts`;
  - `packages/core/src/canonical-json.ts` and `packages/core/test/canonical-json.test.ts`.
- Modify: `packages/db/src/tenant-tables.ts` (register `audit_events`), and `packages/db/src/errors.ts` (`DMS02`: "change rejected by the audit log guard").

**Interfaces:**
- Consumes: `withDealer`, `AppTx`, `isSensitiveKey`, `Clock`/`SystemClock`.
- Produces:
  - `canonicalJson(value: unknown): string`: sorted keys, no whitespace; throws on `undefined`, functions and non-finite numbers.
  - `appendAudit(tx: AppTx, e: { actorUserId: string | null; locationId?: string; requestId?: string; action: AuditAction; target: string; meta?: Record<string, unknown> }, clock: Clock = SystemClock): Promise<void>`.
  - `verifyAuditChain(dealerId: string): Promise<{ ok: true; count: number } | { ok: false; brokenAtSeq: number }>`. It runs under `withDealer`.
  - `type AuditAction`, as in v5.
- Hashing:
  - hash = `sha256(prev_hash + canonicalJson({seq, at, actor_user_id, location_id, request_id, action, target, meta}))`;
  - the first `prev_hash` is `"genesis:" + dealerId`;
  - appends are serialized with `pg_advisory_xact_lock(hashtextextended('dms:audit|' || dealer_id, 0))`;
  - `meta` is rejected if any key, at any depth, satisfies `isSensitiveKey`.

- [ ] **Step 1: Write the failing tests**:
  - `chain verifies after 3 appends`;
  - `app role cannot update or delete` (`DbError`, `rlsViolation` false);
  - `app role cannot truncate`;
  - `tampering detected at seq 2` (the owner edits a row with the trigger disabled inside a test transaction);
  - `concurrent appends keep a gapless seq` (20 parallel appends on a second app connection via `openAppDb`);
  - `meta with key ssn|dl|dob is rejected`;
  - `meta allows deadline and middleName`;
  - `canonicalJson ignores key order`;
  - `audit at comes from the injected clock`.
- [ ] **Step 2: Run** `pnpm --filter @dms/db --filter @dms/core test`. Expected: FAIL.
- [ ] **Step 3: Implement**. The leak suite picks up `audit_events` automatically: its UPDATE and DELETE checks see the missing privileges and expect a flat denial.
- [ ] **Step 4: Run** `pnpm verify`. Expected: PASS.
- [ ] **Step 5:** Owner review, then commit `git commit -m "feat(db): append-only hash-chained audit log"`.

### Task 9: Hardened Hono API with verified dealer context

**Files:**
- Create:
  - `apps/api/src/{app,server,client}.ts`;
  - `apps/api/src/middleware/{request-id,security-headers,error-handler,rate-limit,dealer-context}.ts`;
  - `apps/api/src/routes/health.ts`;
  - `apps/api/test/{dealer-context,hardening,rate-limit}.test.ts`;
  - `apps/api/vitest.config.ts` (`dbTestConfig("api")`).
- Dependencies: `hono@4.13.23`, `@hono/node-server@2.1.11`.

**Interfaces:**
- Consumes: `withDealer`, `memberships`, `@dms/core` errors and logger, `@dms/config`.
- Produces:
  - `createApp(deps: { config; clock; logger; db }): Hono`, with routes **chained** so `export type AppType` works for `hc<AppType>`;
  - `c.get("requestId")`: a server-generated UUIDv7. A client-sent `X-Request-Id` is **ignored**;
  - `c.get("dealer") = { dealerId, membershipId, role }`, from `X-Dealer-Id`, verified by reading the membership **inside** `withDealer(X)`. That works under RLS without the lister role;
  - `GET /health` → `{ status: "ok" }`; `GET /ready` → DB and S3 checks, plus `checkCatalog(appDb)`. A non-empty report returns 503 and logs only the problem names. Startup also runs it once and refuses to serve on failure;
  - `createRateLimiter({ capacity: number; refillPerSec: number; clock: Clock; key: (c) => string })`: an in-memory token bucket that returns 429 `rate_limited`. There is no third-party limiter.
- Hardening:
  - `secureHeaders` with explicit `contentSecurityPolicy: { defaultSrc: ["'self'"], frameAncestors: ["'none'"] }`;
  - CORS allowlist = `DMS_WEB_ORIGIN`;
  - `bodyLimit(1 MB)`, whose `onError` returns the envelope `413 payload_too_large`;
  - the error handler maps `AppError`, `DbError` (as 500 `internal_error`, logged by sqlState only) and anything else (500, no stack);
  - DB queries are capped by the role-level `statement_timeout = 15s`. Hono's `timeout` doesn't cancel queries, so it isn't used;
  - the logger records method, route, status, ms and requestId, never bodies.

- [ ] **Step 1: Write the failing tests:**
  - `GET /health 200`;
  - `dealer route without X-Dealer-Id → 400 dealer_required`;
  - `non-member dealer → 403`;
  - `disabled membership → 403`;
  - `dealer switch does not leak`;
  - `unknown error returns 500 with requestId and no stack`;
  - `response has security headers` (CSP included);
  - `oversized body → 413 envelope`;
  - `disallowed origin gets no CORS headers`;
  - `client X-Request-Id is ignored`;
  - `rate limiter blocks then refills on the injected clock`;
  - `ready returns 503 when the catalog check fails`.

  Use a test-only session stub until Task 11.
- [ ] **Step 2: Run** `pnpm --filter api test`. Expected: FAIL.
- [ ] **Step 3: Implement**. Every dealer-scoped handler runs inside `withDealer`.
- [ ] **Step 4: Run** `pnpm verify`. Expected: PASS.
- [ ] **Step 5:** Owner review, then commit `git commit -m "feat(api): hardened hono app with verified dealer context"`.

### Task 10: Location context and API location leak suite

**Files:**
- Create:
  - `apps/api/src/middleware/location-context.ts` and `apps/api/src/scope.ts`;
  - `packages/db/src/schema/license-documents.ts`: `license_documents(dealer_id, id, location_id null, kind enum('dmv_license','bond','sellers_permit','business_license','zoning_letter','lease','fbns','other'), number, issued_on date, expires_on date, file_key, created_at)`;
  - a migration from `pnpm db:generate --name license_documents`, with `tenantRlsSql` appended;
  - `apps/api/src/routes/license-documents.ts` (list/create/get);
  - `apps/api/test/location-scope.test.ts` and `apps/api/test/location-suite.test.ts`.

**Interfaces:** unchanged from v5:
- `requireLocation()`;
- `allowedLocationIds(c): Promise<string[] | "all">`;
- `scopeToLocations(table, ids)`;
- `auditor` is read-only (403 `read_only_role`).

`listLocationTables()` throws if the registry is empty.

- [ ] **Step 1: Write the failing tests:**
  - `sales at A cannot read B by id` (`X-Location-Id: A` → 404; `X-Location-Id: B` → 403);
  - `sales list shows only A rows`;
  - `owner sees A and B`;
  - `create with location B by sales at A → 403`;
  - `auditor cannot write`.

  `location-suite.test.ts` iterates `listLocationTables()`. For every table with a list route, sales at A never receives a B row. Tables without routes are listed as skipped.
- [ ] **Step 2: Run**. Expected: FAIL.
- [ ] **Step 3: Implement**; register `license_documents` via `registerLocationTable`.
- [ ] **Step 4: Run** `pnpm verify`. Expected: PASS.
- [ ] **Step 5:** Owner review, then commit `git commit -m "feat(api): location context, scoping and license documents"`.

### Task 11: Login with mandatory MFA, step-up and roles (Better Auth)

**Files:**
- Dependencies: `better-auth@1.7.29`, `@better-auth/drizzle-adapter@1.7.29`, `@better-auth/passkey@1.7.29`. Never pin below 1.7.7 (GHSA-44jh-23m7-hpcf, GHSA-965c-763c-88jm).
- Modify:
  - `docker/postgres/init/02-roles.sql`: add `dms_auth LOGIN NOBYPASSRLS NOCREATEDB` (password from `DMS_AUTH_PASSWORD`);
  - `.env.example` (append with `printf … >> .env.example`): `DMS_AUTH_PASSWORD=`, `DATABASE_URL_AUTH=postgres://dms_auth:__DMS_AUTH_PASSWORD__@127.0.0.1:5432/dms`, `DMS_AUTH_SECRET=`;
  - `scripts/gen-env.sh`: fill the two new secrets;
  - `packages/config`: `DATABASE_URL_AUTH`, and `DMS_AUTH_SECRET` (≥ 32 bytes).
- Create:
  - `packages/db/src/schema/auth.ts`:
    - columns added to `users`: `name`, `email_verified`, `image`, `updated_at`, `two_factor_enabled`;
    - new tables `session` (plus the `mfa_verified_at` column), `account`, `verification`, `two_factor`, `passkey`, and `auth_failures(subject_hash, kind, count, window_start, locked_until)`. `subject_hash` is an HMAC-SHA256 of the normalized email, keyed by `DMS_AUTH_SECRET`, so unknown emails are counted and lock exactly like real ones;
    - a port of `pnpm dlx auth@1.7.29 generate` output, using snake_case columns.
  - A migration from `pnpm db:generate --name auth`, with these grants appended. Default privileges from `01-roles.sql` give `dms_app` (and later `dms_worker`) full DML on every new table, so the migration **revokes first**:
    - `REVOKE ALL ON app.session, app.account, app.verification, app.two_factor, app.passkey, app.auth_failures FROM dms_app` (and `dms_worker` if it exists);
    - `REVOKE INSERT ON app.users FROM dms_app`;
    - `GRANT SELECT ON app.session TO dms_app`;
    - `dms_auth`: `GRANT USAGE ON SCHEMA app`, full DML on the six auth tables, and SELECT, INSERT and UPDATE on `users`. No grant on any tenant table.
  - `apps/api/src/auth/{config,hooks,session-policy,lockout}.ts`;
  - `apps/api/src/middleware/{require-session,require-mfa,require-recent-mfa,require-role}.ts`;
  - `apps/api/test/auth.test.ts` and `docs/adr/0007-auth-session-policy.md`.
- Modify:
  - `packages/db/src/registry.ts`: `GLOBAL_TABLES` gains the six auth tables, and `GLOBAL_TABLE_PRIVILEGES` is keyed by role (`dms_app`, `dms_auth`);
  - `packages/db/test/helpers/seed.ts`: `seedUser` creates a credential account through `dms_auth`, and `enrollTotp(userId)` returns the secret for tests;
  - `packages/db/test/helpers/setup-worker.ts`: `GRANT CONNECT` on each per-worker test database to `dms_auth`;
  - `apps/api/src/app.ts`: mount `app.all("/api/auth/*", (c) => auth.handler(c.req.raw))` after CORS, and remove the Task 9 stub.
- Better Auth settings (`config.ts`):
  - `database: drizzleAdapter(authDb, { provider: "pg", schema })`, where `authDb` is a pool on `DATABASE_URL_AUTH`;
  - `advanced.database.generateId: () => newId()`;
  - `emailAndPassword: { enabled: true, disableSignUp: true, minPasswordLength: 12, maxPasswordLength: 128 }`;
  - `session: { expiresIn: 1800, updateAge: 60, additionalFields: { mfaVerifiedAt } }`, giving a 30-minute sliding idle limit;
  - `trustedOrigins: [DMS_WEB_ORIGIN]`;
  - `rateLimit: { enabled: true, storage: "memory" }`;
  - plugins:
    - `twoFactor({ issuer: brand.name, backupCodeOptions: { amount: 10, storeBackupCodes: "encrypted" }, accountLockout: { enabled: true, maxFailedAttempts: 5, durationSeconds: 900 } })`;
    - `passkey({ rpName: brand.name, rpID, origin: DMS_WEB_ORIGIN, authenticatorSelection: { userVerification: "required" } })`;
    - `bearer({ requireSignature: true })`;
    - `haveIBeenPwned()` when not testing.
- Custom code (Better Auth doesn't provide these):
  - `hooks.after` sets `session.mfa_verified_at` (from the `Clock`) after a TOTP, backup-code or passkey sign-in.
  - `hooks.before` rejects `trustDevice: true` with 400 `trust_device_disabled`.
  - `requireSession` uses the injected `Clock` for two checks:
    - a **12-hour absolute** limit from `session.created_at`;
    - a **30-minute idle** limit from `session.updated_at`, which Better Auth refreshes every 60 s.

    Better Auth's own `expiresIn` uses system time, so it is only a second line of defense (ADR 0007).
  - `requireMfa`: 403 `mfa_required` unless the session's `mfa_verified_at` is not null. It is set only after a TOTP or backup-code check, a passkey sign-in with user verification, or completed TOTP enrollment. A user with no MFA method can only reach the enrollment routes. Only `/api/auth/*`, `/health` and `/ready` skip it.
  - `requireRecentMfa(600_000)`: 403 `step_up_required`.
  - Password lockout in `auth_failures`, keyed by `subject_hash`: 5 wrong passwords in 15 minutes lock the account for 15 minutes (429). Unknown emails take the same path, so the status, body and timing class are identical.
  - Audit `auth.login`, `auth.logout`, `auth.mfa_enrolled`, `auth.mfa_failed` and `auth.locked`, written under each dealer returned by `dealersForUser`.

**Interfaces:**
- Produces:
  - `requireSession()`, `requireMfa()`, `requireRecentMfa(maxAgeMs = 600_000)` and `requireRole(...roles: Role[])`;
  - `c.get("user") = { id, email }` and `c.get("session") = { id, mfaVerifiedAt: Date | null, createdAt: Date }`;
  - `seedUser(dealerId, role, locationIds, opts?: { totp?: boolean; password?: string })`, which returns `{ userId, membershipId, email, password, totpSecret? }`.

- [ ] **Step 1: Write the failing tests:**
  - `unauthenticated → 401`;
  - `api rejects non-MFA session`;
  - `TOTP-verified session passes`;
  - `recovery code works once`;
  - `sales blocked from requireRole("owner","fi")`;
  - `5 failed TOTP codes lock 15 minutes → 429` (sign-in and step-up);
  - `5 wrong passwords lock 15 minutes → 429`;
  - `login with unknown email takes same path as wrong password`;
  - `idle session expires after 30 min` (via `requireSession` and `FixedClock`);
  - `passkey-only user with user verification passes requireMfa`;
  - `unknown email also returns 429 after 5 failures`;
  - `absolute session limit 12h`;
  - `step-up required after 10 min`;
  - `bearer token from a TOTP-verified login works for API calls`;
  - `password under 12 chars rejected`;
  - `public sign-up is disabled`;
  - `trust-device cannot skip MFA`;
  - `passkey config requires user verification`;
  - `backup codes are not stored in plaintext`;
  - `auth role cannot read tenant tables`;
  - `app role cannot read account or two_factor`;
  - `auth.login is audited per dealer`.
- [ ] **Step 2: Run** `pnpm --filter api test auth`. Expected: FAIL.
- [ ] **Step 3: Implement**. First check the Better Auth 1.7.29 docs for each setting named above, and record any difference in ADR 0007, together with the backup-code decision (encrypted, not hashed; owner decision 2026-12-01).
- [ ] **Step 4: Run** `pnpm verify`. Expected: PASS. Run the security review.
- [ ] **Step 5:** Owner review, then commit `git commit -m "feat(auth): mandatory MFA, step-up, roles, cookie and bearer sessions"`.

### Task 12: Signed license keys, entitlements and the `ee/` locations capability

**Files:**
- Create:
  - `packages/entitlements/src/{catalog,plans,license,check,index}.ts`;
  - `packages/entitlements/plans.yaml`;
  - `packages/entitlements/keys/public.pem`, a placeholder dev public key (the production key is added at release);
  - `packages/entitlements/test/{license,check,plans}.test.ts`;
  - `packages/entitlements/test/helpers/keys.ts`, a throwaway Ed25519 pair.
- `plans.yaml` (working draft, values from spec §5.8):
  - `community`: all `core.*`, `maxLocations: 1`, $0;
  - `hosted_core`: $49/mo;
  - `hosted_pro`: $99/mo;
  - `selfhost_pro`: $50/mo;
  - `extra_location`: $25/mo;
  - annual discount 17%;
  - prices in cents.
- Create:
  - `packages/ee/src/locations.ts` (header `// SPDX-License-Identifier: LicenseRef-DMS-Commercial`) and `packages/ee/src/index.ts`;
  - `apps/api/src/middleware/require-feature.ts`, `apps/api/src/routes/{locations,license,entitlements}.ts` and `apps/api/test/entitlements.test.ts`;
  - `packages/db/src/schema/licenses.ts` (`dealer_licenses(dealer_id, id, token text, license_id, plan, expires_at, installed_at, installed_by)`), and a migration from `pnpm db:generate --name licenses`, with `tenantRlsSql` appended.

**Interfaces:** unchanged from v5:
- `type Feature`, `type LicensePayload`;
- `verifyLicense(token, publicKeyPem, now, expect?)` (token format `base64url(payload).base64url(ed25519Signature)`);
- `resolveEntitlements({ token, dealerId, now })`;
- `requireFeature(f)` → 402 `upgrade_required`, plus audit `entitlement.denied`;
- `GET /entitlements`;
- `POST /locations` (owner; core creates the first location and delegates to `ee` `createAdditionalLocation(...)` after that);
- `POST /license` (owner, `requireRecentMfa`; audit `license.installed`).

- [ ] **Step 1: Write the failing tests.** These are the v5 unit tests:
  - `valid signed key verifies`;
  - `tampered payload fails`;
  - `key for another dealer is rejected`;
  - `expired promotion key falls back to Community`;
  - `core features present with no key`;
  - `plans.yaml that removes a core feature is rejected`;
  - `no signing code outside test helpers`.

  And the API tests:
  - `first location created without any key`;
  - `second location → 402 with no key, entitlement.denied audited`;
  - `second location succeeds with promotion key`;
  - `pro key with extraLocations: 1 allows 2 locations, blocks the 3rd`;
  - `export route works with no key`;
  - `after promotion expiry existing locations stay readable`.
- [ ] **Step 2: Run** `pnpm --filter @dms/entitlements test && pnpm --filter api test entitlements`. Expected: FAIL.
- [ ] **Step 3: Implement** with Node `crypto` Ed25519: `generateKeyPairSync("ed25519")` only in test helpers, and `crypto.verify(null, …)` in `license.ts`. Zod-validate the payload and `plans.yaml`. Register `dealer_licenses`.
- [ ] **Step 4: Run** `pnpm verify`. Expected: PASS, with `packages/entitlements` coverage ≥ 95%.
- [ ] **Step 5:** Owner review, then commit `git commit -m "feat: signed license keys, entitlements and ee additional-locations capability"`.

### Task 13: Customers with masked PII and logged reveal

**Files:**
- Create:
  - `packages/db/src/schema/customers.ts`: `customers(dealer_id, id, first_name, last_name, phone, email, ssn_ct, ssn_bidx, dl_ct, dl_state char(2), dl_bidx, dob_ct, preferred_language enum('en','es','zh','tl','vi','ko') default 'en', created_at, updated_at)`. It is dealer-wide, not location-scoped;
  - a migration from `pnpm db:generate --name customers`, with `tenantRlsSql` appended;
  - `packages/contracts/src/customers.ts`;
  - `apps/api/src/routes/customers.ts` and `apps/api/test/customers.test.ts`.

**Interfaces:**
- Consumes:
  - `withCustomerKey`, `encryptField` (AAD `{ dealerId, table: "customers", column: "<col>_ct", rowId }`) and `readField`;
  - `getBlindIndexKey(tx, dealerId, "ssn" | "dl")` and `blindIndex`;
  - `appendAudit`, `requireRole`, `requireRecentMfa`.
- Produces: unchanged from v5. The routes are:
  - `POST /customers`;
  - masked `GET /customers/:id`;
  - `POST /customers/:id/reveal` (`owner`/`fi` + step-up; audit `pii.reveal` with `meta.fields` as field names only);
  - `GET /customers?ssn=` (blind index);
  - `GET /customers?q=` (prefix search, `limit` ≤ 100, UUIDv7 cursor).

- [ ] **Step 1: Write the failing tests:**
  - `sales sees masked SSN`;
  - `fi reveal returns full SSN and audits`;
  - `reveal needs recent MFA`;
  - `sales reveal → 403, no audit row`;
  - `lookup by SSN ignores dashes`;
  - `ssn and dl blind indexes use different column keys`;
  - `shredded customer reads as destroyed` (200, `{ ssn: "destroyed" }`);
  - `create customer logs no ssn`;
  - `list is cursor-paginated and capped at 100`.
- [ ] **Step 2: Run**. Expected: FAIL.
- [ ] **Step 3: Implement**. Register `customers`. Never return or log `*_ct`. The `*_bidx` values aren't removed by shredding: Plan 7's retention job clears them (ADR 0006).
- [ ] **Step 4: Run** `pnpm verify`. Expected: PASS.
- [ ] **Step 5:** Owner review, then commit `git commit -m "feat: customers with encrypted PII, masking and audited reveal"`.

### Task 14: Web foundation: platform, i18n, UI kit, SPA skeleton and budgets

**Files:**
- Dependencies:
  - runtime: `react@19.3.1`, `react-dom@19.3.1`, `@tanstack/react-router@1.170.46`, `@tanstack/react-query@5.108.4`, `radix-ui@1.8.1`, `cn@0.5.2`, `class-variance-authority@0.7.1`, `lucide-react@1.85.0` and `sonner@2.0.8`;
  - dev: `vite@8.4.0`, `@vitejs/plugin-react@6.3.0`, `@tanstack/router-plugin@1.170.0`, `tailwindcss@4.3.5`, `@tailwindcss/vite@4.3.5`, `tw-animate-css@1.4.0`, `shadcn@4.23.1`, `@playwright/test@1.65.2` and `@axe-core/playwright@4.14.1`;
  - **not** `next-themes`.
- Create:
  - `packages/platform/src/{index,web}.ts` (the `Platform` interface as in v5) and `packages/platform/test/web.test.ts`;
  - `packages/i18n/src/{index,en,es}.ts` and `packages/i18n/test/i18n.test.ts`;
  - `packages/ui/`:
    - `components.json` (made with `pnpm dlx shadcn@4.23.1 init -b radix`);
    - `src/styles/globals.css`: `@import "tailwindcss"`, `@import "tw-animate-css"`, `@custom-variant dark (&:where(.dark, .dark *))`, brand tokens from `brand.css`, and `@source` covering `apps/web`;
    - `src/theme.ts`: `useTheme()`, a local light/dark/system hook;
    - components `button`, `input`, `card`, `select`, `dialog`, `form` and `sonner`, with the sonner wrapper using `useTheme`, not `next-themes`.
  - `apps/web/`:
    - `components.json`;
    - `vite.config.ts`: `tanstackRouter({ target: "react", autoCodeSplitting: true })` **before** `react()`, `tailwindcss()`, and `build.manifest: true`;
    - `src/main.tsx`, `src/router.tsx` (`defaultPreload: "intent"`, `defaultPreloadStaleTime: 0`) and `src/routes/__root.tsx`;
    - `playwright.config.ts`, with a `webServer` array for api and web.
  - `scripts/size-check.ts` and `apps/web/budgets.json` (initial JS ≤ 250 KB gzip, route chunk ≤ 100 KB). The script reads `dist/.vite/manifest.json`: initial JS is the `isEntry` chunk plus the closure of its static `imports`, and `isDynamicEntry` chunks are route chunks.
  - The root script `pnpm size`, and a CI step after `build`.
- Modify:
  - `packages/brand/scripts/sync.ts`: render `icon-192.png`, `icon-512.png` and `apple-touch-icon.png` from `logo-mark.svg` with a Playwright `page.screenshot({ omitBackground: true })`, and add them to the manifest;
  - `biome.json`: `noRestrictedGlobals: ["navigator"]`, with an override for `packages/platform/**`.

**Interfaces:**
- Produces:
  - `usePlatform(): Platform`;
  - `t(key: MessageKey, vars?: Record<string, string | number>): string`, plus `setLocale("en" | "es")`;
  - `useTheme(): { theme: "light" | "dark" | "system"; setTheme }`;
  - `@dms/ui` components;
  - `checkBudgets(manifestPath, budgets): { ok: boolean; initialKb: number; routes: { file: string; kb: number }[] }`.

- [ ] **Step 1: Write the failing tests:**
  - `web platform secureStore round-trips`;
  - `es falls back to en for missing key`;
  - `every t() key used in apps/web exists in en`;
  - `size check fails when initial JS exceeds budget` (fixture manifest);
  - `size check ignores dynamic route chunks in the initial total`;
  - `brand sync renders 192 and 512 PNG icons`;
  - `lint forbids navigator outside packages/platform` (a fixture file run through Biome).
- [ ] **Step 2: Run** `pnpm test`. Expected: FAIL.
- [ ] **Step 3: Implement** the files above.
- [ ] **Step 4: Run** `pnpm verify && pnpm --filter web build && pnpm size`. Expected: PASS. Run `ui-reviewer`.
- [ ] **Step 5:** Owner review, then commit `git commit -m "feat(web): platform, i18n, ui kit and spa skeleton with budgets"`.

### Task 15: Web auth screens: login, MFA, recovery, step-up and idle lock

**Files:**
- Create:
  - `apps/web/src/lib/api.ts`: a typed `hc<AppType>` client that sends credentials, `X-Dealer-Id` and `X-Location-Id`, and maps the error envelope to toasts;
  - `apps/web/src/lib/auth.ts`: the auth context for `createRootRouteWithContext`;
  - `apps/web/src/lib/idle.ts`: 30-minute idle → lock screen;
  - routes `login`, `mfa` (enroll + verify), `mfa/recovery` and `_app` (layout whose `beforeLoad` redirects to `/login` or `/mfa`);
  - `apps/web/src/components/step-up-dialog.tsx`;
  - `apps/web/e2e/login.spec.ts`.

**Interfaces:**
- Consumes: the Task 11 auth routes, `@dms/ui`, `t()`, and `seedUser(..., { totp })` via an E2E seed fixture.
- Produces: `useStepUp(): () => Promise<void>`, which opens the step-up dialog and resolves after verification. Route guards are UX only; the API enforces every rule.

- [ ] **Step 1: Write the failing E2E tests** in `login.spec.ts`:
  - `seeded owner signs in, is forced to /mfa, enrolls TOTP and reaches the dashboard` (the TOTP code is computed in the test);
  - `/ before MFA redirects to /mfa`;
  - `recovery code signs in once`;
  - `idle 30 minutes shows the lock screen` (`page.clock`);
  - `step-up dialog appears for a reveal after 10 minutes`.
- [ ] **Step 2: Run** `pnpm --filter web test:e2e login`. Expected: FAIL.
- [ ] **Step 3: Implement**. All copy goes through `t()`.
- [ ] **Step 4: Run** `pnpm verify && pnpm test:e2e && pnpm size`. Expected: PASS. Run `ui-reviewer`.
- [ ] **Step 5:** Owner review, then commit `git commit -m "feat(web): login, mfa, recovery, step-up and idle lock"`.

### Task 16: Web app shell: switchers, plan banner, customers and settings

**Files:**
- Create:
  - `apps/api/src/routes/me.ts`: `GET /me/dealers`, using `dealersForUser` with the session user id and `requireMfa`;
  - `apps/web/src/routes/_app/{index,customers,customers.$id,settings.locations,settings.license}.tsx`;
  - the sidebar (Inventory, Deals, Customers, Records, Settings), the dealer switcher, the location switcher (allowed locations only), the plan banner (`GET /entitlements`; days left when ≤ 90) and the EN/ES toggle;
  - `apps/web/e2e/{locations,a11y}.spec.ts`.
- Loaders use `queryClient.query({ ...opts, staleTime: "static" })` (`ensureQueryData` is deprecated in Query 5.108). Lists use `staleTime: 30_000`. Create-customer is optimistic (`onMutate(vars, context)`).

**Interfaces:**
- Consumes: Tasks 10–15.
- Produces: the complete Phase 1 shell.

- [ ] **Step 1: Write the failing tests:**
  - `GET /me/dealers lists only the user's dealers` (API);
  - E2E `locations.spec.ts`: `owner installs a test promotion key and creates a second location`; `sales assigned to location A sees only A in the switcher`;
  - E2E `login.spec.ts`: add `customers page shows a masked SSN` and `switching to ES changes the sidebar labels`;
  - E2E `a11y.spec.ts`: axe (tags `wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`) finds no `serious` or `critical` violations on login, mfa, dashboard, customers and settings, in light and dark mode.
- [ ] **Step 2: Run**. Expected: FAIL.
- [ ] **Step 3: Implement** with shadcn `Form`, `Input`, `Button`, `Card`, `Select`, `Dialog` and `Sonner`.
- [ ] **Step 4: Run** `pnpm lint && pnpm verify && pnpm test:e2e && pnpm size`. Expected: PASS. Run `ui-reviewer` and the security review.
- [ ] **Step 5:** Owner review, then commit `git commit -m "feat(web): fast wrap-ready SPA shell with MFA, i18n and dealer/location switchers"`.

### Task 17: Background worker

**Files:**
- Dependency: `pg-boss@12.40.1` (ESM; `import { PgBoss } from "pg-boss"`; Node ≥ 22.12).
- Modify:
  - `docker/postgres/init/02-roles.sql`: add `dms_worker LOGIN NOBYPASSRLS NOCREATEDB`, with `statement_timeout 15s`;
  - `.env.example` (append): `DMS_WORKER_PASSWORD=` and `DATABASE_URL_WORKER=…dms_worker…`;
  - `scripts/gen-env.sh` and `@dms/config`.
- Create:
  - a migration from `pnpm db:generate --custom --name worker_role`. It contains:
    - `GRANT USAGE ON SCHEMA app TO dms_worker`;
    - per-table grants equal to `dms_app`'s on the **current** tenant tables. There are **no default privileges** for `dms_worker`, so every later migration that adds a table grants it explicitly. `tenantRlsSql` gains an optional `grants` argument that emits the app and worker grants together;
    - `GRANT EXECUTE ON FUNCTION app.list_dealer_ids() TO dms_worker` (as `dms_lister`, via `SET LOCAL ROLE`, since only the owner can grant), and add `"dms_worker"` to `SECURITY_DEFINER_ALLOWLIST["list_dealer_ids()"]`;
  - `packages/db/src/schema/notifications.ts`: `notifications(dealer_id, id, location_id null, kind, subject_id, threshold_days int, body_key, body_vars jsonb, created_at, read_at)`, with unique `(dealer_id, kind, subject_id, threshold_days)`, and a migration from `pnpm db:generate --name notifications` with `tenantRlsSql` appended;
  - `apps/worker/src/queues.ts`: `export const QUEUES = ["audit.verify", "license.expiry", "entitlement.expiry"] as const`;
  - `scripts/pgboss-migrate.ts`: runs as `dms_owner`. It starts PgBoss with `migrate: true`, so schema `pgboss` is created and migrated, then calls **`createQueue` for every name in `QUEUES`**, then grants `dms_worker` USAGE and DML on `pgboss`. `pnpm db:migrate` calls it;
  - `packages/db/test/helpers/vitest.ts`: `dbTestConfig(prefix, { pgboss?: boolean })`. With `pgboss: true`, global setup runs the pg-boss migration and grants on the template too. `apps/worker` uses `dbTestConfig("worker", { pgboss: true })`;
  - `apps/worker/src/index.ts`: `new PgBoss({ connectionString: DATABASE_URL_WORKER, migrate: false, createSchema: false })`. It never calls `createQueue`, because the queues already exist from `pgboss-migrate`. Then `work`/`schedule`, with a graceful `stop()` on SIGTERM. A test checks whether `send` needs more than DML; if it does, the grant goes into `pgboss-migrate`, never CREATE;
  - `apps/worker/src/jobs/{audit-verify,license-expiry,entitlement-expiry}.ts`;
  - `apps/worker/test/jobs.test.ts` and `apps/worker/vitest.config.ts`;
  - `packages/db/test/helpers/setup-worker.ts`: also `GRANT CONNECT` on each per-worker test database to `dms_auth` and `dms_worker`, when those roles exist. Task 11 adds the same for `dms_auth`;
  - `packages/db/src/dealers.ts`: add `listDealerIds(db: WorkerDb): Promise<string[]>`;
  - `packages/db/src/catalog.ts`: add `workerProblems`. On every table in `app`, `dms_worker`'s privileges must be a subset of `dms_app`'s (so an append-only revoke can't miss the worker). It also flags `dms_worker` membership in any role, and any grant on auth tables. The check reads `has_table_privilege('dms_worker', …)`, so it runs on the app connection;
  - `docker/{api,web,worker}.Dockerfile`.
- Modify: `docker/compose.dev.yml`, so `pnpm dev:up --full` adds `api`, `web` and `worker`. Register `notifications` via `registerLocationTable`.
- Modify `.github/workflows/ci.yml`: add an `images` job that builds the three images. Spec §5.1 tooling requires these extra steps, each GitHub Action pinned by commit SHA:
  - a container vulnerability scan (Trivy) that fails on HIGH/CRITICAL;
  - an SBOM (CycloneDX) uploaded as an artifact;
  - keyless signing with cosign (GitHub OIDC; no stored keys), on `main` only.

**Interfaces:**
- Consumes: `verifyAuditChain`, `license_documents`, `dealer_licenses`, `Clock`, `withDealer` (the worker process calls `initAppDb(DATABASE_URL_WORKER)`).
- Produces:
  - `registerJobs(boss: PgBoss, deps: { clock: Clock; logger: Logger }): Promise<void>`;
  - the jobs `audit.verify`, `license.expiry` and `entitlement.expiry`, each daily (`schedule(name, cron, data, { tz: "America/Los_Angeles" })`). Each one iterates `listDealerIds()` and runs per dealer under `withDealer`. Job payloads carry **ids only**: the `pgboss` tables have no RLS;
  - handlers are idempotent, because `retryLimit` defaults to 2: notifications insert with `ON CONFLICT DO NOTHING` on the unique key.

- [ ] **Step 1: Write the failing tests:**
  - `audit.verify ok on intact chain`;
  - `audit.verify alerts on tampered chain`;
  - `license.expiry notifies at 90/30/7 days exactly once each` (`FixedClock` walking 100 days);
  - `expired license document is reported as expired`;
  - `promotion key reminder at 30 days`;
  - `jobs run under withDealer per dealer`;
  - `a retried job creates no duplicate notification`;
  - `worker role can list dealers but app role cannot`;
  - `worker reads nothing without a dealer setting`;
  - `worker privileges never exceed the app's` (catalog self-test: a grant only to `dms_worker` is flagged);
  - `test databases have the pgboss schema and queues`.
- [ ] **Step 2: Run** `pnpm --filter worker test`. Expected: FAIL.
- [ ] **Step 3: Implement**.
- [ ] **Step 4: Run** `pnpm verify`; then `pnpm dev:up --full` serves `http://localhost:5173`. Expected: PASS. Run the security review.
- [ ] **Step 5:** Owner review, then commit `git commit -m "feat(worker): audit verification and license/promotion expiry reminders"`.

### Task 18: Synthetic seed data, backup/restore and Plan 1 acceptance

**Files:**
- Create `packages/db/src/seed.ts` (`pnpm db:seed`; deterministic: `fakePerson(seed)`, `fakeVin(seed)`). It seeds:
  - the dealer "Example Motors Inc." with the locations "Main Lot" and "Second Lot";
  - users owner/fi/sales/auditor `@example.test`, created through `dms_auth` (sign-up is off). Each has TOTP enrolled, and a dev-only TOTP secret is printed once;
  - 200 synthetic customers (encrypted fields via `@dms/crypto`);
  - license documents with varied expiry dates.

  It refuses to run when `NODE_ENV=production`.
- Create:
  - `scripts/db-backup.sh`: `compose exec -T postgres pg_dump -U postgres -Fc dms` (using `scripts/lib/compose.sh`) to `backups/<timestamp>.dump`, plus a sha256 file and a MinIO mirror. It runs **as the Postgres superuser**: FORCE RLS makes `pg_dump` as `dms_owner` fail;
  - `scripts/db-restore.sh`: restores into a new DB `dms_restore_check`, then runs `verifyAuditChain` for every id from `list_dealer_ids` (on the worker role, against the restore DB) and prints counts;
  - `scripts/test/review-focus.test.ts` and `scripts/perf/api-p95.ts`, plus the root script `pnpm perf:api`;
  - `scripts/test/backup-restore.slow.test.ts`;
  - `docs/runbooks/local-dev.md` and `docs/runbooks/key-handling.md` (MASTER_KEY, `DMS_AUTH_SECRET`, the license public key, and master-key rotation with `rotateMasterKey(old, new, listDealerIds())`).

- [ ] **Step 1: Write the failing tests:**
  - `seed is deterministic` (two runs produce the same row hashes);
  - `seed refuses production`;
  - `review focus tests exist`;
  - `backup runs as a role that sees every dealer` (the dump contains rows from both seeded dealers);
  - `backup then restore keeps audit chain valid` (slow).
- [ ] **Step 2: Run**. Expected: FAIL.
- [ ] **Step 3: Implement**.
- [ ] **Step 4: Run** `pnpm verify && pnpm test:slow && pnpm perf:api`. Expected: PASS, p95 ≤ 150 ms.
- [ ] **Step 5:** Owner review, then commit `git commit -m "chore: synthetic seed, backup/restore check and plan 1 acceptance"`. Then write `docs/progress/plan-1-report.md` (tasks, test counts, budgets measured, deferred items) and stop.

---

## Later plans (each written after the previous one ships)

2. **Dealer and location onboarding:**
   - resumable wizards (spec §5.7) and a readiness checklist;
   - required-document gates;
   - **per-location business hours and closure calendar** (needed for the CARS cancellation deadline, CA-CARS-03);
   - posted-notice print pack including the 36-pt CARS sign (CA-CARS-10).
3. **Inventory & NMVTIS gate:**
   - vPIC decode/cache;
   - location-scoped vehicles and recon costs;
   - the vehicle state machine;
   - dated NMVTIS PDF upload and the CA warning label;
   - trade-in intake.
4. **Compliance engine & CA pack v0:**
   - dated, cited YAML rules applied per location; a verified rule is a hard stop, others are acknowledged warnings;
   - fees (doc fee $85/$70, CA-CARS-17), deadlines and CARS eligibility;
   - restocking fee and total price (CA-CARS-02, 03, 05, 11);
   - golden tests.
5. **Documents:**
   - Buyer's Guide EN/ES;
   - retail purchase contract with the CARS first-page statement, "not a governmental fee" line, no application fee and returned-check fee ≤ $15 (CA-CARS-09);
   - the "3-Day Right to Cancel Used Car Purchase or Lease" document in the deal language (CA-CARS-08, 15);
   - odometer statement and privacy notice;
   - signed-scan finalization.
6. **Desking & deals:**
   - cash and buyer-arranged-loan deals per location;
   - `executed_at` vs `delivered_at` (CA-CARS-01) and odometer at delivery and return (CA-CARS-04);
   - dated tax table and the doc-fee cap;
   - total-of-payments quotes (CA-CARS-12);
   - add-ons rejected in Phase 1;
   - the CARS cancellation flow with 48-h refund timer, trade-in return, damage documentation and fee calculation (CA-CARS-06, 07, 18);
   - OFAC screen and the 8300 alert.
7. **Records:**
   - write-once deal jacket, hash ledger, legal hold;
   - retention timers (2 / 3 / 7 years, CA-CARS-16);
   - per-location DMV inspection export;
   - the crypto-shred job.
8. **Handoff, comms, feed & reports:**
   - eROS worksheet export and TLP deadlines;
   - the first-written-communication log with total price (CA-CARS-11);
   - CSV feed with sold-unit removal and 48-h reminders;
   - cross-location reports.
9. **(Phase 2) Native apps:** Tauri 2 `apps/desktop` for Windows, macOS, Linux and Android, with the `packages/platform` Tauri implementation, keychain token storage, signed builds and auto-update.
