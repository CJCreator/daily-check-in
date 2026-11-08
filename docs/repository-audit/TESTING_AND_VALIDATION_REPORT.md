# Testing and Validation Report

Audit date: 2026-11-08. Everything below was executed by the auditor unless marked "static review". No repository file was modified; all commands ran in an isolated scratch copy with identical dependency versions. Finding IDs reference `MASTER_FINDINGS.csv`.

## 1. How validation was run

| Step | Outcome | Notes |
|---|---|---|
| `bun install --frozen-lockfile` in the repository | **Failed** | 17 tarballs in `bun.lock` point at Lovable's private npm mirror (`europe-west4-npm.pkg.dev/lovable-core-prod/sandbox-npm-cache`); the audit sandbox's egress policy denied that host. Public npm serves the same versions with byte-identical `sha512` integrity, so the lockfile was rewritten to `registry.npmjs.org` **in a scratch copy only** and installed there (457 packages). See OPS-02. |
| Toolchain | Bun 1.4.4, Node 22.23 (ICU 78.3), Postgres 16.15, Chromium (pre-installed Playwright) | CI pins Bun 1.3.8; the Bun difference did not affect any result except the ICU-sensitive test in §3.1. |
| Real database | Local Postgres 16 with a hand-built Supabase shim: `anon`/`authenticated`/`service_role`/`supabase_admin` roles, `auth` schema with `auth.uid()`/`jwt()`/`role()`, Supabase default privileges, `storage` tables from `tests/fixtures/storage-schema-shim.sql`, and **stub** `pg_cron`/`pg_net` extensions (schedule/unschedule record rows; `net.http_post` is a no-op) | pg_cron and pg_net are not installable here. Results that depend on real `pg_net` behaviour are marked as shim artefacts. |
| Browser | Vite dev server bound to `127.0.0.1` (the default `::` bind is unsupported in the sandbox); `/api/public/health` pointed at a local stub because the real Supabase gateway is unreachable from the sandbox | Playwright fixtures mock every Supabase call, so this does not change what the tests exercise. |

## 2. Commands executed and results

| Command | Result | Time | Classification |
|---|---|---|---|
| `bun run typecheck` | **PASS** (0 errors) | 18.6 s | Only `src/`, `vite.config.ts`, `eslint.config.js` are included; `tests/` and `scripts/` are never type-checked (OPS-11). |
| `bun run lint` | **PASS**, 2 warnings | 7 s | Both `react-hooks/exhaustive-deps` in `src/features/approvals/hooks/useApprovalsActions.ts:96,152` (`act` missing from `useCallback` deps). |
| `bun run build` | **PASS** | 9.2 s | Nitro Cloudflare worker output; client JS 2,056.9 KB total, CSS 111.1 KB. |
| `bun run test:budgets` | **FAIL** | 2 s | Two core-route chunks exceed the 150 KB budget: `QueryState-*.js` 178.1 KB and `data-*.js` 279.7 KB. The harness also reports "Initial Entry JS: 0.0 KB" because it searches for a `client-*.js` file the build no longer emits, so the entry-chunk budget is dead; the "synthetic latency" section prints hard-coded constants (`scripts/check-budgets.ts:44-50`). See OPS-12, PERF-01. |
| `bun run test:unit` | **1155 pass / 2 fail** (1157 tests, 112 files) | 2.5 s | Failures analysed in §3.1. |
| `bun run test:node` (`.mjs` files under `node --test`) | 49 pass | 1 s | These seven files also run under `bun test`, so they execute twice (QA-03). |
| `bun run test:integration` without a database | 20 pass / **585 skip** (605 tests, 45 files) | 0.3 s | 42 of 45 files are `describe.skipIf(!TEST_DATABASE_URL)`; a default run exercises only the in-memory simulator (QA-01). |
| `bun run test:perf` | 11 pass | 0.1 s | Pure-function micro-benchmarks; no latency, load or DB is measured (QA-11). |
| `bun run test:coverage` | **FAIL** (aborted by the 2 unit failures) | 2.8 s | Coverage table still produced: overall 62.40 % functions / 69.43 % lines. Of the 11 gated modules, three are under the 90 % line threshold and would fail the gate once the unit failures are fixed: `chain-flow.server.ts` 49.44 %, `leave-balance.server.ts` 85.17 %, `approval.ts` 86.67 %. Passing: `payroll.ts` 97.79, `fnf.ts` 100, `tax.ts` 98.73, `offboarding.server.ts` 100, `notify.server.ts` 97.52, `month.ts` 100, `timezone.ts` 95.35, `attendance.ts` 94.48. |
| `bun audit` | **16 advisories** (6 high, 9 moderate, 1 low) | 3 s | See §5 and SEC-05. |
| `bun test tests/integration/apply-migrations.test.ts` with `TEST_DATABASE_URL` | **7 pass** | 0.8 s | All 99 migrations `0000`–`0098` replay from an empty database without error. |
| `bun test tests/integration` with `TEST_DATABASE_URL` | **601 pass / 4 fail** | 22.8 s | Three failures need real `pg_net` (`net.http_request_queue` does not exist in the stub); one is the migration replay re-run on an already migrated database, which the test's own README says cannot be repeated. No application defect among the four. |
| `psql -f scripts/verify-production.sql` against the replayed database | 44 checks, **0 FAIL**, 12 INFO | 1 s | INFO rows are expected on a fresh database (no HR admin, `app_base_url` not set, jobs never run). |
| Playwright `tests/e2e tests/a11y` (run 1, health probe returning 503) | 3 pass / 57 fail | 3.0 min | Every failure was the fixture's "page logged console.error" guard tripping on the 503 from `/api/public/health`. The fixture mocks Supabase but not the health probe, so the "no backend" browser suite still depends on the live Supabase gateway (QA-19). |
| Playwright (run 2, health probe healthy) | **57 pass / 3 fail** | 2.4 min | All 24 e2e tests pass; 30 axe-core scans (light + dark, authenticated screens) report no serious or critical violations. The 3 failures are `tests/a11y/landing.spec.ts`, which visits `/` unauthenticated; the page attempts a real request to the Supabase host (`ERR_TUNNEL_CONNECTION_FAILED` in this sandbox). Environment-caused here, but it also shows the spec assumes a public landing page that was removed in Phase 5 (QA-20). |

Commands not run and why: `bun run dev` default bind (IPv6 unsupported in sandbox; worked with `--host 127.0.0.1`); `scripts/backup-db.ts`, `restore-db.ts`, `dr-drill.ts`, `seed-company.ts`, `grant-admin.ts` (need live Supabase credentials or would write data); `drizzle-kit` (no migration URL and `drizzle/schema.ts` is a stub); any production or Lovable Cloud check.

## 3. Confirmed defects surfaced by execution

### 3.1 Two unit tests fail on a clean checkout

1. **`tests/unit/audit-log.test.ts:238` — audit CSV timestamp format is runtime-dependent.** The test expects `02-Mar-2026`; `formatIstTimestamp` (`src/lib/audit-log.ts:249-262`) uses `Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", … })`, which renders `02 Mar 2026` on ICU 78 and `02-Mar-2026` on older ICU data. Both the exported audit CSV and the test depend on the host's ICU version. Fix: format the date with an explicit pattern (`date-fns` is already a dependency) and pin the test to it. (QA-21)
2. **`tests/unit/prod-catch-up-script.test.ts:38` — committed production catch-up kit is not reproducible.** Regenerating `scripts/prod-catch-up-0060-0098.sql` with `scripts/build-prod-catch-up.ts` yields one differing line: the sha256 recorded for migration `0061_tighten_config_read_access` (`8504f970…` committed vs `24589830…` generated). The committed kit will write a `drizzle.__drizzle_migrations` hash that does not match the committed migration file, so the tracker row will not reconcile with the file on disk. The migration file's last change (2026-10-09) predates the kit (2026-10-30), so the kit was generated from an uncommitted or differently normalised copy of 0061. Fix: regenerate and commit the kit; add the guard test to CI. (DB-xx / OPS-17)

### 3.2 Coverage gate would fail even after 3.1 is fixed

`chain-flow.server.ts` (approval-chain routing and escalation) has 49.44 % line coverage against a 90 % gate; `approval.ts` and `leave-balance.server.ts` are also under. `tests/README.md:77` states 80 % for `fnf.ts`/`approval.ts`, the script enforces 90 % (QA-13).

### 3.3 Asset budget gate fails

See `test:budgets` above (PERF-01). The budget document (`docs/ci-budgets.md`) reports the same budgets as "Passing" and "merge-blocking", neither of which is true today.

## 4. Test suite assessment (static review, verified by execution where noted)

### 4.1 Inventory

| Tier | Files | Tests | Runner | Notes |
|---|---|---|---|---|
| Unit | 112 (+1 helper) | 1,157 | 72 `bun:test`, 40 `node:test` | 7 `.mjs` files duplicate `.ts` suites; 14 files assert on source text rather than behaviour |
| Integration (simulated) | 3 | 20 | mixed | Run against `tests/fixtures/test-db.ts`, an in-memory PostgREST/RLS stand-in |
| Integration (real Postgres) | 42 | 585 | `bun:test` | Skip silently without `TEST_DATABASE_URL`; never run in CI |
| Perf | 3 | 11 | mixed | Pure-function timings; "100 concurrent users" runs against the in-memory simulator |
| E2E | 10 specs | 24 | Playwright | All Supabase traffic mocked by `tests/fixtures/playwright-fixtures.ts`; specs 06 and 09 state in their headers that they do not create a payroll run or start an offboarding |
| A11y | 2 specs | 6 (× 32 screens) | Playwright + axe | Light and dark; landing spec targets a route that now redirects |

### 4.2 Quality findings (details in `CODE_AUDIT_REPORT.md`, QA section)

- **The always-on integration tier is a simulator that defaults to "allow".** `tests/fixtures/test-db.ts:568` `default: return true` for any table not in its 20-case switch; it models 29 of 63 tables and 7 of 15 RLS helper functions. A default `bun test` can therefore pass while real RLS fails. The real-Postgres tier that would catch this is opt-in and absent from CI. (QA-01, P0)
- **Four `.mjs` suites test private copies of the code.** `payroll.test.mjs`, `customization.test.mjs`, `nav.test.mjs`, `rollover.test.mjs` import nothing from `src/` and re-implement the functions they "test" (`payroll.test.mjs:4` "Mirroring the exact functions from src/lib/…"). Changes to `src/lib/payroll.ts` cannot fail them. (QA-02, P1)
- **Meta-tests.** 14 unit and 4 integration files `readFileSync` source and assert on strings such as `"min-h-[44px] min-w-[44px]"`, `"<Sheet"`, or regexes over `src`. They pin implementation details rather than behaviour; a few (`no-inline-role-checks`, `no-ai-guardrail`, `audit-coverage`, `prod-catch-up-script`, `permissions-matrix`) are legitimate structural guards. (QA-04)
- **Server functions are largely untested.** 28 of 37 `*.functions.ts` files have no test importing them, including `reimbursements.functions.ts` (money out), `tax.functions.ts`, `bulk-salaries.functions.ts`, `access.functions.ts` (role grants), `documents.functions.ts` (PII files). `tests/unit/audit-coverage.test.ts:5-9` notes handlers "cannot be called without the framework". (QA-14, P1)
- **Authorization helper barely tested.** `tests/unit/authz-server.test.ts` covers only `grantedFrom`; `requirePermission`, `requireOrgPermission`, `hasPermission`, `hasOrgPermission` have no direct tests. (QA-07)
- **Two runners, two assertion styles** across every tier (`node:test`/`node:assert` vs `bun:test`/`expect`). (QA-06)
- **Naming by remediation batch** (`batch1-high-severity`, `wp7-wp8-remediation`, `f22-fingerprint`, …) hides what behaviour is covered. (QA-05)
- **Date rot risk**: 88 test files hard-code `2026-MM-DD`; 4 mix those with `new Date()`; three mutate `process.env.TZ` at runtime after `Intl` may already be initialised. (QA-10)
- **E2E journeys are screen-render checks.** Only spec 09 stubs `**/_serverFn/**`; other specs let server-function calls reach the dev server, which without a service-role key throws, so nothing in the browser suite proves a payroll run or an offboarding end to end. (QA-08, P1)
- **Positives**: real `fast-check` property tests for payroll, leave balance, approval chain and F&F; the real-Postgres fixture (`tests/fixtures/real-db.ts`) runs each assertion in a rolled-back transaction under `SET LOCAL ROLE` with Supabase JWT claims; read/write matrices, catalogue invariants, function-exposure and column-security tests are thorough; `isolate-env.ts` strips live credentials from unit runs; the Playwright fixture fails on any page error with an empty allow-list.

## 5. Dependency audit (`bun audit`)

| Package | Advisories | Exposure |
|---|---|---|
| `xlsx@0.18.5` (direct) | High: prototype pollution (GHSA-4r6h-8v6p-xvw6), ReDoS (GHSA-5pgg-2g8v-p4x9) | **Parses HR-uploaded files** in `src/lib/bulk-upload.ts:40,101` and `src/routes/_authenticated/holidays.tsx:175,229`; also used for exports. The npm build has not been updated since 2022; fixed versions ship only from the SheetJS CDN. |
| `zod@3.25.76` (direct) | High: memory exhaustion on oversized constrained collections (GHSA-mrhx-c7xc-m3w5, fixed in 4.6.6) | Used by 11 server-function validators. |
| `vite@8.1.5` (direct, exact pin) | 1 low, 2 moderate, 2 high (`launch-editor`) | Dev-server only. |
| `source-map-js@1.2.1` | High: event-loop DoS | Build-time only. |
| `seroval`, `esbuild`, `minimatch`, `launch-editor` | Moderate | Build/dev toolchain. |

No automated dependency update or audit step exists (`renovate`/`dependabot`/`bun audit` absent). `bunfig.toml`'s 24-hour `minimumReleaseAge` is the only supply-chain control.

## 6. Missing or weak coverage, prioritised

| Priority | Workflow / module | Current proof | Gap |
|---|---|---|---|
| P0 | RLS and column grants under real Postgres | 585 tests exist and pass on replay | Not run in CI; silently skipped locally |
| P1 | Payroll run create → calculate → finalize → publish through server functions | Unit tests on `payroll.ts`; e2e renders mocked screens | No test calls `payroll.functions.ts` handlers; no end-to-end run against a database |
| P1 | F&F draft → clearance → settle | Unit tests on `fnf.ts` (100 %) | `fnf.functions.ts` (1,739 lines) untested; the three P1 money defects (SRV-01/02/03) are exactly in the untested glue |
| P1 | Reimbursements approve → pay through payroll | None | 462-line server module, money out |
| P1 | Role grant/revoke (`access.functions.ts`, `authz.server.ts`) | `role-grants.server.ts` unit tests | Permission gate helpers and server functions untested |
| P1 | Cron sweeps end to end | `cron-job.test.ts` with injected deps | Handlers in `routes/api/public/cron/*` never invoked; production has never run them (runbook) |
| P2 | Skip-level `override()` (payroll lock, balance) | None found | See SRV-12 |
| P2 | Bulk upload parsing of hostile spreadsheets | None | `xlsx` CVEs; no size cap before parse (FE-54) |
| P2 | Audit CSV export formatting | Failing test | Locale dependency |
| P2 | `/api/public/health`, `cron-auth.ts` | None direct | |
| P3 | Accessibility in CI | Local axe scans pass | Not executed in CI |

## 7. Recommended validation strategy

1. **Restore tests to CI in three jobs** (`unit` → lint, typecheck, `test:unit`, `test:coverage`, `test:budgets`; `real-postgres` → `services: postgres` using the Supabase image or GHCR mirror, `apply-migrations` then `real-db-*`, then `verify-production.sql`; `browser` → production build, Playwright e2e and a11y with the health probe stubbed). Make `TEST_DATABASE_URL` mandatory in the `real-postgres` job so skips become failures.
2. **Make server functions testable**: move each `.handler()` body into an exported function in a `*.server.ts` module taking `(db, actor, input)`; unit-test those with the real-Postgres fixture. Start with `fnf.functions.ts`, `payroll.functions.ts`, `reimbursements.functions.ts`, `access.functions.ts`.
3. **Delete the four `.mjs` re-implementations** and the `test:node` script; convert the remaining `node:test` files to `bun:test`.
4. **Replace source-grep meta-tests** on UI with `renderToString` + role/ARIA queries or with ESLint rules; keep the structural guards (`permissions-matrix`, `no-inline-role-checks`, `prod-catch-up-script`, `audit-coverage`).
5. **Add a `tsconfig.test.json`** and a `typecheck:tests` script so `tests/` and `scripts/` are type-checked.
6. **Fix the two failing tests and the coverage shortfall** (`chain-flow.server.ts`), then re-enable the gate.
7. **Add `bun audit` (fail on high) and a dependency bot**; replace `xlsx` for parsing untrusted uploads (SheetJS CDN build or `exceljs`), bump `zod`.
8. **One real-backend smoke journey** (nightly, not per-PR): seed → onboard → mark → approve → create run → finalize → publish → download payslip, against a disposable Supabase project.
9. **Rename remediation-batch test files** by behaviour; add `@flaky` discipline only when needed (currently zero tagged tests, so the quarantine project is empty).
