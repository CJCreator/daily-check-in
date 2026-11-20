# Repository analysis

> Maintained by AI-EOS (repository-analyst). Every claim cites evidence as `path:line` or a command and its output.
> Status is decided by reading implementation logic, **never from file names alone**.
> Task REPO-001, 2026-10-30. This is static analysis plus `bun run typecheck` and `bun run lint`. No test suite was run,
> and no seeded browser session was opened by this analyst. Unless stated otherwise, paths are relative to the project root
> `daily-check-in/`.

## Summary

CheckInDaily is an internal HRMS. It covers attendance, leave and approval chains, payroll with PF/ESI/PT/TDS, F&F
offboarding, documents, letters, assets, reimbursements and retention. It is built on TanStack Start (React 19, Vite 8)
with Supabase (Postgres RLS, Auth, Storage). Server logic lives in 165 `createServerFn` handlers under `src/lib`. The schema
comes from 99 SQL migrations (`drizzle/migrations/0000`–`0098`).

At code level the app is in reasonable shape:

- `tsc` passes.
- Every `.from()` table and `.rpc()` function used in `src/` exists in the migrations.
- The generated Supabase types match the 63 live tables.
- The permission catalogue is the same in TypeScript and SQL.

The weak points are elsewhere:

1. **The seed cannot build the documented baseline on a clean stack.** Three defects block it: the `user_roles` conflict,
   payslips inserted into a published run, and failures on re-run.
2. **The `admin` role is under-built.** Navigation, page gates, self-service permissions, second-person confirmation and
   idle timeout all fall short of `spec.md` (C-10 is confirmed).
3. **Alumni navigation has a dead link.**
4. **No end-to-end test uses real or seeded data.** All 10 E2E specs and both a11y specs answer Supabase from mocks.
5. **UI issues are visible statically.** Missing loading/error states, legacy product names, scheduler jargon, pulses,
   hard-coded palette colours, and raw tables with no scroll wrapper.

## Technology stack

<!-- ai-eos:begin detect -->
Detected by `aieos detect` (1679 files scanned). Confirm each item by reading the code.

- Languages: TypeScript (742), JavaScript (347)
- Stacks: JavaScript / Node.js [.claude/worktrees/wp7-wp9-remediation/.output/package.json]; TypeScript / Node.js [.claude/worktrees/wp7-wp9-remediation/package.json]; JavaScript / Node.js [.output/package.json]; TypeScript / Node.js [package.json]
- Frameworks: React
- Test frameworks: Playwright, node:test
- Package managers: npm, bun
- CI: .github/workflows/ci.yml · Containers: —
- Entry points: .claude/worktrees/wp7-wp9-remediation/.output/./server/index.mjs (package.json main); .output/./server/index.mjs (package.json main); playwright-report/index.html

Candidate checks (not yet registered):

| Check | Category | Command | Source |
|---|---|---|---|
| CHK-NODE-CLAUDE-WORKTREES-BUILD | build | `cd ".claude/worktrees/wp7-wp9-remediation" && bun run build` | .claude/worktrees/wp7-wp9-remediation/package.json scripts.build |
| CHK-NODE-CLAUDE-WORKTREES-LINT | lint | `cd ".claude/worktrees/wp7-wp9-remediation" && bun run lint` | .claude/worktrees/wp7-wp9-remediation/package.json scripts.lint |
| CHK-NODE-CLAUDE-WORKTREES-UNIT | unit | `cd ".claude/worktrees/wp7-wp9-remediation" && bun test` | .claude/worktrees/wp7-wp9-remediation/package.json scripts.test |
| CHK-NODE-CLAUDE-WORKTREES-INTEGRATION | integration | `cd ".claude/worktrees/wp7-wp9-remediation" && bun run test:integration` | .claude/worktrees/wp7-wp9-remediation/package.json scripts.test:integration |
| CHK-NODE-CLAUDE-WORKTREES-E2E | e2e | `cd ".claude/worktrees/wp7-wp9-remediation" && bun run test:e2e` | .claude/worktrees/wp7-wp9-remediation/package.json scripts.test:e2e |
| CHK-NODE-CLAUDE-WORKTREES-TYPECHECK | typecheck | `cd ".claude/worktrees/wp7-wp9-remediation" && npx --no-install tsc --noEmit` | .claude/worktrees/wp7-wp9-remediation/tsconfig.json |
| CHK-NODE-BUILD | build | `bun run build` | package.json scripts.build |
| CHK-NODE-LINT | lint | `bun run lint` | package.json scripts.lint |
| CHK-NODE-TYPECHECK | typecheck | `bun run typecheck` | package.json scripts.typecheck |
| CHK-NODE-UNIT | unit | `bun test` | package.json scripts.test |
| CHK-NODE-INTEGRATION | integration | `bun run test:integration` | package.json scripts.test:integration |
| CHK-NODE-E2E | e2e | `bun run test:e2e` | package.json scripts.test:e2e |
<!-- ai-eos:end detect -->

Detection note: the detector also scanned the stale worktree `.claude/worktrees/wp7-wp9-remediation` and the build output
`.output/`. Ignore both: the app is the project root. Only the `CHK-NODE-*` checks without the worktree prefix apply.

| Layer | Technology | Version | Evidence |
|---|---|---|---|
| Framework | TanStack Start + TanStack Router | 1.168.60 / 1.170.41 | `package.json` dependencies; `src/routes/_authenticated/route.tsx:16` (`createFileRoute`) |
| UI | React, Radix UI, Tailwind CSS 4, lucide-react, sonner | ^19.2.0, ^4.2.1 | `package.json`; `src/styles.css` (OKLCH tokens, `:103-145`) |
| Data fetching | TanStack Query | ^5.101.1 | `src/routes/_authenticated/route.tsx:27` (`ensureQueryData`) |
| Build | Vite, nitro (beta), `@lovable.dev/vite-tanstack-config` | 8.1.5, 3.0.260603-beta, 2.26.5 | `package.json` devDependencies, `vite.config.ts` |
| Backend | Supabase (Postgres + RLS, Auth, Storage) via `@supabase/supabase-js` | ^2.116.0 | `src/integrations/supabase/client.ts`, `client.server.ts`, `auth-middleware.ts` |
| Schema | Plain SQL migrations (`drizzle-kit` only for tooling) | 99 files, 0000–0098 | `drizzle/migrations/` |
| Validation | zod | ^3.25.76 | `src/lib/chains.functions.ts:30` |
| Runtime / package manager | Bun (scripts, `bun test`) | — | `package.json` scripts, `bunfig.toml`, `bun.lock` |
| Tests | bun:test, Playwright, @axe-core/playwright, fast-check | ^1.63.0, ^4.13.0 | `playwright.config.ts`, `tests/` |
| Language | TypeScript | ^5.8.3 | `tsconfig.json`; `bun run typecheck` → exit 0 |

## Entry points

| Entry point | Kind | Evidence |
|---|---|---|
| `src/start.ts`, `src/server.ts`, `src/router.tsx` | Server/SSR bootstrap and router | `src/server.ts:90` (CSP still allows `'unsafe-inline'`, TODO) |
| `src/routes/__root.tsx` | UI root layout | `src/routes/__root.tsx:32` |
| `src/routes/_authenticated/route.tsx` | Auth and role guard for 37 screens (`ssr: false`) | `:16-58` |
| `src/routes/index.tsx` | `/` redirects to `/home` or `/auth` | `:8-13` |
| `src/routes/auth.tsx`, `src/routes/set-password.tsx` | Sign-in, forgot password, set password | `auth.tsx:85-91`, `set-password.tsx:106-107` |
| `src/routes/api/public/cron/*.ts` (9 files) | Scheduled-job HTTP endpoints: alumni-expiry, approval-timeouts, document-expiry, leave-accrual, leave-rollover, offboarding-advance, probation-review, retention, work-sessions | file list; auth via `src/integrations/supabase/cron-auth.ts` (not read: UNVERIFIED) |
| `src/routes/api/public/health.ts` | Health endpoint | file list |
| `scripts/seed-company.ts` | CLI seed (3 modes: mock, direct SQL, supabase_client) | `:2478-2527` (SQL), `:2528-2899` (client) |

## Major modules

| Module | Responsibility | Key files | Depends on |
|---|---|---|---|
| Navigation and access model | Role → nav, route reachability, hubs | `src/lib/nav.ts` (622 lines), `src/lib/roles.ts`, `src/lib/permissions.ts` | permissions catalogue |
| Permissions | TS mirror of DB `role_permissions` | `src/lib/permissions.ts:76-136`; DB `drizzle/migrations/0068_permissions_catalogue.sql:110-147` | — |
| Attendance and work sessions | Punch, breaks, checkout, overrides, regularization | `src/lib/approvals.functions.ts:1636` (`punchAttendance`), `src/lib/worktime.functions.ts:353-409`, `src/lib/regularization.functions.ts:12` | `work_sessions`, `attendance_entries` |
| Requests and approval chains | Submit, decide, batch, withdraw, cancel, timeouts | `src/lib/approvals.functions.ts:500-901`, `src/lib/leave-approval.server.ts`, `src/lib/chain-flow.server.ts` | SQL `transition_request` (0077) |
| Payroll | Runs, blockers, calculate, finalize, publish, payslips, statutory exports | `src/lib/payroll.functions.ts:95-1940`, `src/lib/payroll-reports.functions.ts:48-353`, `src/lib/tax-payroll.server.ts` | 0082 immutability and second-person triggers |
| Offboarding and F&F | Lifecycle, clearances, settlement, PDFs | `src/lib/fnf.functions.ts:105-1600`, `src/features/offboarding/*` | 0019, 0084 |
| Phase-6 HR capabilities | Documents, letters, assets, reimbursements, onboarding checklist, locations, retention, HR reports | `src/lib/{documents,letters,assets,reimbursements,onboarding-checklist,locations,retention,hr-reports}.functions.ts` | 0090–0096 |
| Admin | Roles & access, audit log, go-live, settings, system health | `src/lib/access.functions.ts:60-300`, `src/features/{access,audit-log,go-live,settings,system-health}` | 0068, 0097 |
| UI shell | Header, nav, idle timeout, notifications, command palette | `src/components/AppShell.tsx`, `NotificationBell.tsx`, `CommandPalette.tsx`, `src/lib/command-palette.ts` | nav.ts |

## APIs

| Method / operation | Path / name | Handler | Auth | Evidence |
|---|---|---|---|---|
| Server functions (165) | `createServerFn` POST/GET RPCs | `src/lib/*.functions.ts` | `requireSupabaseAuth` middleware plus `requirePermission` / `requireOrgPermission` | e.g. `src/lib/worktime.functions.ts:354`, `src/lib/company.functions.ts:48-50`, `src/lib/retention.functions.ts:23` |
| HTTP GET/POST | `/api/public/cron/{9 jobs}` | `src/routes/api/public/cron/*.ts` | Cron secret (`cron-auth.ts`; UNVERIFIED) | file list |
| HTTP GET | `/api/public/health` | `src/routes/api/public/health.ts` | public (UNVERIFIED) | file list |
| Supabase REST/RPC from browser | `employees`, `user_roles`, `mark_first_login`, etc. | `src/lib/data.ts:95-123` | user JWT + RLS | `src/lib/data.ts:110` |

Server functions with **no call site** outside their own file (unwired or dead): `submitLeaveRequest`
(`src/lib/approvals.functions.ts:500`), `forceResolveLeaveRequest` (`:629`), `getRequestStageDetails` (`:901`),
`listAssetHistory` (`src/lib/assets.functions.ts:116`), `setEmployeeRole` (`src/lib/employee.functions.ts:267`),
`recordSalaryRevision` (`:952`), `getEmployeeSalaryHistory` (`:1026`), `getSalaryAsOf` (`:1063`),
`getOptionalHolidayQuota` (`src/lib/holidays.functions.ts:349`), `getWeekOffRules` (`src/lib/week-off.functions.ts:12`;
it may be used inside its own file) and `checkInWorkSession` (`src/lib/worktime.functions.ts:353`). The search counted
word references across `src/` per exported name.

## Data and database

- **Migrations:** 99 files, 0000–0098. They create 68 tables; 5 are later dropped (`demo_requests` in 0088;
  `payout_batches`, `payout_transactions`, `gl_journal_entries` and `gl_journal_lines` in 0078). That leaves 63 live
  tables.
- **Generated types:** `src/integrations/supabase/types.ts` lists the same 63 tables (set difference against the
  migrations: empty both ways).
- **Table references:** every `.from("<table>")` in `src/` resolves to a live table. The only other name, `branding`, is a
  storage bucket (`src/lib/company.functions.ts:212-213`).
- **RPC references:** every `.rpc()` name exists as a SQL function: `accrue_leave_slot`, `approve_comp_off_credit`, `can`,
  `can_manage_team`, `current_employee_id`, `finalize_payroll_run`, `has_org_permission`, `has_role`,
  `lock_leave_balance`, `mark_first_login`, `next_letter_number`, `publish_payroll_run`, `request_regularization`,
  `retention_run`, `revoke_role_guarded`, `signup_open`, `sync_asset_clearances`, `transition_reimbursement`,
  `transition_request`.
- **Column-level check:** typed queries pass `tsc` (exit 0). Untyped `as any` query sites, such as
  `src/lib/holidays.functions.ts:101,185`, `src/lib/regularization.functions.ts:39` and 53 `as any` uses in
  `payroll.functions.ts`, are **UNVERIFIED** at column level.
- **Database guards relevant to tests:**
  - Payroll runs: finalize/publish immutability and second person (`0082_payroll_finalized_immutable.sql:21-94`).
  - Payslips: no INSERT into a finalized or published run (`0082:100-147`).
  - F&F: second person (`0084_fnf_second_person.sql:16-83`).
  - `employees.location_id` is NOT NULL with a default of HO (`0095:76-99`).
  - Bootstrap signup (`0022:13-39`).
- **Environment fact (orchestrator):** the local stack now has every 0000–0098 object. FACT-2 in
  `engineering/requirements.md:59` is stale.

## Authentication and authorization

- **Identity:** Supabase email and password (`src/routes/auth.tsx:85-91`). The session lives in client storage, so the
  authenticated layout runs with `ssr: false` (`src/routes/_authenticated/route.tsx:8-17`).
- **Guard:** `beforeLoad` does the following (`src/routes/_authenticated/route.tsx`):
  - Resolves `meQuery` (`:27-28`).
  - Applies the alumni allow-list `["/home", "/my-payslips", "/profile"]` (`:36-44`).
  - Checks `canReachPath(roles, path, { skipLevelOverride })` (`:52`). Note that `isSettledAlumni` is not passed here.
- **Reachability:** derived from the nav model (`src/lib/nav.ts:454-465`), plus permission checks (`:466-508`) and
  deny-by-default (`:547-548`).
- **Permissions:** `src/lib/permissions.ts:76-136` mirrors `0068:110-147`. Some pages also gate on `isHrAdmin`
  (`src/lib/data.ts:424-426`, meaning `people.edit` at org scope): chains, bulk-salaries, payroll-runs, salary-rules,
  settings and system-health. An admin-only user therefore fails these page gates.
- **Database:** `has_org_permission`, `can` and RLS are the security boundary. Server functions use `requirePermission`
  (`src/lib/authz.server.ts:28`).
- **Idle timeout:** 30 minutes for HR and 60 minutes for managers and team leads (`src/lib/security.ts:8,10`). It is keyed
  on `people.edit` (`src/components/AppShell.tsx:135-144`).

## Tests

| Suite | Framework | Command | Approx. count | Last observed result |
|---|---|---|---|---|
| Unit | bun:test (+ node:test `.mjs`) | `bun run test:unit` | ~150 files in `tests/unit` | Not run (REPO-001 was told to stop before running suites) |
| Integration | bun:test; `real-db-*` need `TEST_DATABASE_URL` (`tests/fixtures/real-db.ts:10`; `describe.skipIf(!testDbUrl)` in `real-db-read-matrix.test.ts:83`) | `bun run test:integration` | 46 files | Not run |
| Perf | bun:test | `bun run test:perf` | 3 files | Not run |
| E2E | Playwright, mocked (`tests/fixtures/auth-fixtures.ts:19` `createMockJwt`; `tests/fixtures/playwright-fixtures.ts:51` route interception) | `bun run test:e2e` | 10 specs, 23 tests | Not run |
| A11y | Playwright + axe, mocked (`authenticateAs`) | `bun run test:a11y` | 2 specs: 26 light screens, 8 dark screens, keyboard test, 3 "landing" scans | Not run |
| Typecheck | tsc | `bun run typecheck` | — | **Pass**: `$ tsc --noEmit`, exit 0 |
| Lint | ESLint 9 | `bun run lint` | — | **Fail**: "✖ 8 problems (6 errors, 2 warnings)", exit 1. All 6 errors are Prettier errors in `logs/seed-company.ts` and `logs/seed-payroll-step.ts` (orchestrator scratch files that ESLint does not ignore). The 2 warnings are `react-hooks/exhaustive-deps` at `src/features/approvals/hooks/useApprovalsActions.ts:96,152` (missing dependency `act`). App source has 0 lint errors. |

Playwright settings: a single Desktop Chrome project (`playwright.config.ts:40-51`), `fullyParallel: true` (`:19`),
`timezoneId: Asia/Kolkata` (`:34`), and `webServer: bun run dev` on port 8080 with `reuseExistingServer` (`:53-58`).

## Configuration

These are environment variable **names** read by code; `.env` was not read. Seed: `LOVABLE_DB_MIGRATION_URL` (takes
precedence), `DATABASE_URL`, `SUPABASE_URL` or `VITE_SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`
(`scripts/seed-company.ts:2479-2480`, `:2529-2530`). Tests: `TEST_DATABASE_URL`, `BASE_URL`, `CI`. The secret files `.env`
and `.env.example` exist; neither was opened. Supabase local config is in `supabase/config.toml` (not read).

## CI/CD

`.github/workflows/ci.yml` runs only lint, typecheck and build (orchestrator-verified, OD-2). No test suite runs in CI.
Lovable syncs the connected branch (`AGENTS.md`).

## Requirement / feature status

Status values: `COMPLETE` (implemented and evidenced), `PARTIAL` (some acceptance criteria unmet),
`MISSING` (no implementation found after searching), `UNVERIFIED` (code exists but behavior not confirmed).

| ID | Requirement / feature | Status | Evidence | Notes |
|---|---|---|---|---|
| REQ-001 | Flow inventory per role | PARTIAL | `engineering/requirements.md:104-212` lists the flows; the route mapping is below | The inventory holds **70** flow IDs (5 AUTH, 16 EMP, 10 TL, 8 MGR, 20 HR, 7 ADM, 3 LIFE, 1 SYS), not 74. Every authenticated route maps to at least one flow (table below). The eight-field inventory (preconditions, steps) does not exist yet. |
| REQ-002 | Seeded E2E sign-in as real users | MISSING | `tests/` holds no seeded suite; all E2E use `createMockJwt` (`tests/fixtures/auth-fixtures.ts:19`) and `page.context().route(...).fulfill` (`tests/fixtures/playwright-fixtures.ts:51-236`); the spec header says so (`tests/e2e/01-new-employee-onboarding.spec.ts:4-8`) | Searched every file under `tests/` (list in Tests) |
| REQ-003 | Local-only pre-flight | MISSING | The seed prefers `LOVABLE_DB_MIGRATION_URL` (`scripts/seed-company.ts:2479-2480`); the client mode uses `SUPABASE_URL` or `VITE_SUPABASE_URL` (`:2529`); no pre-flight script exists in `scripts/` | `tests/fixtures/isolate-env.ts` exists but was not read (UNVERIFIED) |
| REQ-004 | Schema and seed verification | PARTIAL | `bun run seed:verify` (`package.json` scripts; verify reads tables from `scripts/seed-company.ts:3010`); DB health checks some objects (`src/lib/database-health.functions.ts:441-466`) | No per-migration (0000–0098) object check |
| REQ-005 | Reset before each run | PARTIAL | `seed:rollback` (`scripts/seed-company.ts:3320-3399`) | A re-run of the seed fails (ISS-03), so rollback plus seed is not repeatable |
| REQ-006 | Deterministic IST and seed dates | PARTIAL | `playwright.config.ts:34`; `tests/fixtures/time-control.ts` exists (not read) | No stale-seed detection |
| REQ-007 | Isolate mutating tests | MISSING | `playwright.config.ts:19` `fullyParallel: true`; no serial groups | — |
| REQ-008 | Auth flows E2E | MISSING | Only mocked `tests/e2e/10-root-redirect.spec.ts:4-17` | — |
| REQ-009 | Employee flows E2E | MISSING | Mocked render-only specs 01, 03 and 06 | — |
| REQ-010 | Team-lead flows E2E | MISSING | Mocked specs 03 and 07 | — |
| REQ-011 | Manager flows E2E | MISSING | Mocked spec 05 | — |
| REQ-012 | HR flows E2E | MISSING | Mocked specs 02, 06 and 09 | — |
| REQ-013 | Admin flows E2E | MISSING | No spec covers `/access`, `/audit-log`, `/data-retention` or `/go-live` | Admin-only persona not seeded (FACT-1) |
| REQ-014 | Cross-role approval chain E2E | MISSING | Mocked spec 04 checks copy only | Unit and real-DB tests exist (`tests/unit/approval-chain.test.ts`, `tests/integration/real-db-transition-request.test.ts`; not run) |
| REQ-015 | Payroll cycle with second person E2E | MISSING | Mocked spec 06 is render-only | DB second-person rule exists (`0082:64-78`); admin cannot confirm (ISS-12) |
| REQ-016 | Offboarding, F&F, alumni E2E | MISSING | Mocked spec 09 is render-only | Alumni dead link (ISS-13) |
| REQ-017 | Permission boundaries | PARTIAL | Mocked `tests/e2e/08-direct-url-role-guards.spec.ts:5-29` (2 roles); unit `tests/unit/nav.test.mjs`, `permissions-matrix.test.ts`; real-DB matrices (env-gated) | No seeded per-role × route sweep; gaps ISS-10 to ISS-14 |
| REQ-018 | Signed-in UI sweep | PARTIAL | Orchestrator sweep 2026-10-30: 7 seeded personas, nav pages at 1440/390 px, 36 routes probed; results in `engineering/issue-inventory.md` (UIS-nn) | Not yet: admin-only persona, dark theme, tablet width, mutating actions |
| REQ-019 | Loading, empty and error states | PARTIAL | `src/components/QueryState.tsx:47-80` used on many screens | Gaps in ISS-24 |
| REQ-020 | Responsive layout | PARTIAL | Not tested; static table findings in ISS-25 | — |
| REQ-021 | Accessibility | PARTIAL | `tests/a11y/accessibility.spec.ts:5-238` (mocked data) | `tests/a11y/landing.spec.ts:8` scans `/`, which now redirects to `/auth` (ISS-28) |
| REQ-022 | Design-system conformance | PARTIAL | Static violations ISS-26, ISS-27 | No `shadow-md`/`-lg`, no gradients and only 4 `rounded-full/lg` outside `components/ui` (grep) |
| REQ-023 | Copy rules | PARTIAL | AI guardrail `tests/unit/no-ai-guardrail.test.ts:7-22`; no AI wording or `@typesafe-ai` in `src` or `package.json` (grep) | Product name and jargon issues ISS-21, ISS-22 |
| REQ-024 | Click-count budgets | UNVERIFIED | `docs/ci-budgets.md`, `scripts/check-budgets.ts` exist (not read) | — |
| REQ-025 | Issue inventory | PARTIAL | Static inventory below | No `.scratch/<slug>/issues/*.md` files yet |
| REQ-026 | Reproducible issues | MISSING | — | — |
| REQ-027 | Flow-test-issue matrix | PARTIAL | Flow table below maps the existing tests | No results column yet (no seeded runs) |
| REQ-028 | One-command local run | MISSING | `package.json` `test:all` = bun suites + `playwright test`, with no pre-flight or reset | CI stays unchanged |

### Flow classification (70 flows)

Legend:

- **COMPLETE (static)**: the code path was read and matches the flow. No seeded run has confirmed it.
- **UNVERIFIED**: implementing code was located but its behaviour was not confirmed.
- **Test**: the existing test that touches the flow, if any. All E2E and a11y tests are mock-only; **no flow has
  real-data E2E coverage.**

| Flow | Implementation (path:line) | Status | Existing test (mock unless noted) | Notes / issue |
|---|---|---|---|---|
| F-AUTH-01 | `src/routes/auth.tsx:85-91` (`signInWithPassword` → `/home`; errors via toast `:117`) | UNVERIFIED | none | Sign-out (in `AppShell`) not traced |
| F-AUTH-02 | `src/routes/set-password.tsx:46` rules shown up front, `:242-250` confirm field, `:106-107,191-209` "Send me a new link"; min length 8 `src/lib/security.ts:7` | COMPLETE (static) | none | — |
| F-AUTH-03 | `src/routes/index.tsx:8-13`; sign-up closed `0022:66` | COMPLETE (static) | e2e 10 | `auth.tsx:42,93-114` still has a sign-up mode, shown while `signup_open()` is true (ISS-17) |
| F-AUTH-04 | `src/lib/data.ts:109-116` → `mark_first_login` (`0002`); HR notified by trigger `employees_notify_first_login` (`0005:29-49`) | UNVERIFIED | none | Meenakshi is seeded `pending` (`scripts/seed-company.ts:554-555`) |
| F-AUTH-05 | `src/components/AppShell.tsx:135-144`, `src/lib/security.ts:8` | PARTIAL | none | Admin-only session has no timeout (ISS-14) |
| F-EMP-01 | `src/components/home/CockpitHome.tsx:200-203` → `punchAttendance` (`approvals.functions.ts:1636`), `startWorkBreak`/`endWorkBreak`/`checkOutWorkSession` (`worktime.functions.ts:371,394,409`) | UNVERIFIED | e2e 01 (render) | `checkInWorkSession` (`:353`) is unused, a second check-in path |
| F-EMP-02 | Same punch from the Home masthead | UNVERIFIED | e2e 01 | C-6 (mark vs. check-in model) |
| F-EMP-03 | `src/routes/_authenticated/mark.tsx:113` (`requestRegularization`) | UNVERIFIED | a11y `/mark` | Month entries have no loading/error state (`mark.tsx:93,106`) (ISS-24) |
| F-EMP-04 | `src/lib/regularization.functions.ts:12,39` → `request_regularization` (0086) | UNVERIFIED | real-db-regularization (env-gated) | — |
| F-EMP-05 | `src/components/leave/LeaveRequestSheet.tsx`, `LeaveSheetHost.tsx` → `submitLeaveRequestRange` (`approvals.functions.ts:525`) | UNVERIFIED | e2e 03 (opens form) | 5 `useQuery` calls in the sheet with no pending/error handling (ISS-24); `submitLeaveRequest` unused |
| F-EMP-06 | `src/routes/_authenticated/requests.tsx` (4 `QueryState`), `src/components/RequestHistory.tsx` | UNVERIFIED | e2e 01, 03 | — |
| F-EMP-07 | `requests.tsx:93` withdraw with undo `:134-153` | UNVERIFIED | none | Undo button `animate-pulse` without `motion-safe` (`:286`) |
| F-EMP-08 | `requests.tsx:119-120` (`cancellation_requested`); `src/lib/leave-approval.server.ts:238-299`; approver side `CancellationSection.tsx` | UNVERIFIED | real-db-leave-cancellation | — |
| F-EMP-09 | Comp-off credited automatically at checkout (`worktime.functions.ts:346-347`), approved in `CompOffCreditsSection.tsx` (`approveCompOffCredit`) | UNVERIFIED | none | No employee-initiated "claim" action found (searched UI call sites of `approveCompOffCredit` and `creditCompOffForSession`) |
| F-EMP-10 | Leave sheet / `LeaveBalanceSummary.tsx` | UNVERIFIED | e2e 03 | — |
| F-EMP-11 | `src/routes/_authenticated/my-payslips.tsx` → `payslipDownloadUrl` (`payroll.functions.ts:1940`, alumni window `:1972-1985`) | UNVERIFIED | e2e 06 (empty state) | Seeded payslip insert fails (ISS-02) |
| F-EMP-12 | `tax-declaration.tsx` → `getTaxDeclaration`/`saveTaxDeclaration` (`tax.functions.ts:76,130`); `src/features/tax/components/Form16Button.tsx`, `my-payslips.tsx:281` | UNVERIFIED | none | No seeded declarations (ISS-07) |
| F-EMP-13 | `my-documents.tsx` → `listMyDocuments` (`documents.functions.ts:109`) | UNVERIFIED | none | Unreachable for alumni (ISS-13); no seeded documents |
| F-EMP-14 | `reimbursements.tsx` → `submitClaim` (`reimbursements.functions.ts:168`) | UNVERIFIED | real-db-reimbursements | — |
| F-EMP-15 | `profile.tsx`; `holidays.tsx` (reachable by any non-alumni user, `nav.ts:449-452`) | UNVERIFIED | a11y `/profile`, `/holidays` | `profile.tsx` uses the prohibited shadcn `Badge` (ISS-27) |
| F-EMP-16 | `src/components/NotificationBell.tsx`; deep links `src/lib/notifications.ts:20-32` | UNVERIFIED | none | — |
| F-TL-01 | `home.tsx` → `CockpitHome` + `TeamBlock.tsx:58` | UNVERIFIED | e2e/a11y Team Lead Home | — |
| F-TL-02 | `decideLeaveRequest` (`approvals.functions.ts:585`) → `transition_request` (0077) | UNVERIFIED | e2e 03 (empty queue) | C-2: stage 2 routes to `hr_admin` (`scripts/seed-company.ts:1231`) |
| F-TL-03 | `src/features/approvals/components/RejectDialog.tsx:142-144` | UNVERIFIED | none | — |
| F-TL-04 | `BatchApproveDialog.tsx`, `ApproveAllDialog.tsx` → `batchDecideLeaveRequests` (`:680`) | UNVERIFIED | a11y keyboard test | — |
| F-TL-05 | `TeamBlock.tsx:205-240` with confirm dialog `:446-504` → `batchOverrideAttendanceEntries` (`approvals.functions.ts:1284`) | UNVERIFIED | none | — |
| F-TL-06 | `report.tsx` + `src/features/reports/useReportEdits.ts` → `overrideAttendanceEntry` (`:1041`) | UNVERIFIED | e2e 07 (grid render) | — |
| F-TL-07 | Approvals queue (regularization type) | UNVERIFIED | none | Decision UI not traced |
| F-TL-08 | `report.tsx`, `work-hours.tsx` → `HrWorkHoursDashboard.tsx` | UNVERIFIED | e2e 07 | Dashboard: 9 queries, 1 `QueryState` (ISS-24) |
| F-TL-09 | `onboarding-checklist.tsx` (team-lead nav `nav.ts:165`) | UNVERIFIED | none | No seeded tasks or probation dates (ISS-07) |
| F-TL-10 | Empty-team banner | UNVERIFIED | none | No persona; banner not located |
| F-MGR-01 | Approvals path as F-TL-02 | UNVERIFIED | none | — |
| F-MGR-02 | Step-in via `src/lib/approval-authority.ts` | UNVERIFIED | none | — |
| F-MGR-03 | `SkipLevelSection.tsx:73-90` → `overrideLeaveRequest` (`approvals.functions.ts:834`) | UNVERIFIED | e2e 05 (reachability) | Section has no `QueryState` |
| F-MGR-04 | `report.tsx`; scope `canEditEmployeeAttendance` (`nav.ts:581-621`) | UNVERIFIED | none | — |
| F-MGR-05 | `/employees` via manager nav (`nav.ts:89`) | UNVERIFIED | none | Salary hiding not verified |
| F-MGR-06 | `onboard.tsx:88-90` (non-HR roles: employee or team lead); server check `src/lib/onboarding.server.ts:103-112` | COMPLETE (static) | none | — |
| F-MGR-07 | `report.tsx`, `work-hours.tsx` (managed scope) | UNVERIFIED | e2e 05 | — |
| F-MGR-08 | `/api/public/cron/probation-review`; recipient resolution `src/lib/onboarding-checklist.server.ts:156-164` | PARTIAL | unit onboarding-checklist-server | Goes to the reporting manager, else the team lead, not necessarily the manager (ISS-20); seed has no probation dates |
| F-HR-01 | `employees.tsx:39-51` (search, `teamId`, sort) | PARTIAL | e2e/a11y `/employees` | No department filter; `teams.department` (0043) never seeded; `getDepartmentForEmployee` (`departments.ts:67`) unused (ISS-19) |
| F-HR-02 | `src/features/employees/EmployeeEditDialog.tsx` → `saveEmployee` (`employee.functions.ts:21`) | UNVERIFIED | none | — |
| F-HR-03 | `onboard.tsx` → `onboardUser` (`onboarding.functions.ts:105`) | UNVERIFIED | a11y `/onboard` | L10 fix not re-read |
| F-HR-04 | `employees_.bulk-upload.tsx`, `BulkUploadFlow.tsx`, `bulk-onboarding.functions.ts` | UNVERIFIED | e2e 02 (render) | — |
| F-HR-05 | `employees_.offboarding.tsx` → `initiateOffboarding`/`updateClearanceCheckpoint`/`saveFnfDraft`/`finalizeAndSettleFnf` (`fnf.functions.ts:383,521,888,1227`); second-person `0084:39-58` | PARTIAL | e2e 09 (render); real-db-fnf-second-person | Cannot settle with seed: no second HR, and admin lacks `fnf.settle` (ISS-05, ISS-12) |
| F-HR-06 | `LeaveBalancesPanel.tsx:49` → `updateLeaveBalance` (reason, `leave-balance.functions.ts:7`); `balances-import.tsx` | UNVERIFIED | real-db-balances-import | — |
| F-HR-07 | Org-scope correction and step-in | UNVERIFIED | e2e 04 | — |
| F-HR-08 | `payroll-runs.tsx` → `createPayrollRun`/`listRunBlockers`/`calculatePayrollRun`/`finalizePayrollRun`/`publishPayrollRun` (`payroll.functions.ts:217,401,503,1245,1766`); wording `BlockersPanel.tsx:55`; TDS `:721`; publish guard `0082:64-78` | PARTIAL | e2e 06 (render); real-db-payroll-immutable | Publish needs a second HR/Admin (none seeded; admin lacks `payroll.publish`) |
| F-HR-09 | `payroll-reports.functions.ts:48,111,195,282,353` (summary, ECR, ESIC, PT, 24Q) | UNVERIFIED | unit payroll-reports | — |
| F-HR-10 | `employees_.bulk-salaries.tsx` → `setBaseSalary` (`payroll.functions.ts:143`) | PARTIAL | none | The salary-history functions are unwired (`employee.functions.ts:952,1026,1063`) |
| F-HR-11 | `policies.tsx`, `chains.tsx`, `holidays.tsx`, `locations.tsx`, `codes.tsx`, `salary-rules.tsx` | UNVERIFIED | a11y (several) | — |
| F-HR-12 | `hr-reports.tsx` → `HrReportsView.tsx` | UNVERIFIED | unit hr-reports | — |
| F-HR-13 | `documents.tsx` → `documents.functions.ts:96-268`; expiry cron | UNVERIFIED | real-db-employee-documents | No seeded documents |
| F-HR-14 | `letters.tsx` → `issueHrLetter` (`letters.functions.ts:164`); designation is typed in by hand (`letters.server.ts:80`) | UNVERIFIED | real-db-letters | There is no `employees.designation` column; the seed's `designation` (`seed-company.ts:379`) is never written |
| F-HR-15 | `assets.tsx` → `AssetRegister.tsx`; `sync_asset_clearances` (0091) | PARTIAL | real-db-assets | Assignment history is unwired (`listAssetHistory`, `assets.functions.ts:116`); no seeded assets |
| F-HR-16 | `decideClaim` (`reimbursements.functions.ts:295`); payroll earning `payroll.functions.ts:737-743,958` | UNVERIFIED | real-db-reimbursements | — |
| F-HR-17 | `NotifyDialog` from `employees.tsx:376` and bulk upload | UNVERIFIED | none | No `QueryState` in `NotifyDialog` |
| F-HR-18 | `pilot-reconciliation.tsx` → `PilotReconciliationView.tsx` | UNVERIFIED | unit pilot-reconciliation | — |
| F-HR-19 | `onboarding-checklist.tsx` | UNVERIFIED | real-db-onboarding-checklist | — |
| F-HR-20 | `payroll.functions.ts:664-675,855-857` (`holidayDatesForEmployee`); `locations.tsx` | UNVERIFIED | real-db-locations | Every seeded employee defaults to HO (`0095:81-99`), so one calendar only |
| F-ADM-01 | `access.tsx` → `src/features/access/*` → `access.functions.ts:60-300`; reachable via `canOpenAccess` (`nav.ts:413-418`) | UNVERIFIED | none | — |
| F-ADM-02 | `audit-log.tsx` → `AuditLogScreen.tsx:28` (`QueryState`) | UNVERIFIED | real-db-audit-immutable | — |
| F-ADM-03 | `settings_.organization.tsx:148-175` (tabs: profile, payslip, aliases, templates); per-tab save `:94-128` | PARTIAL | a11y `/settings/organization` (HR) | No integrations UI anywhere (grep "Integrations"); admin-only blocked (ISS-10) |
| F-ADM-04 | `system-health.tsx:105-121,197-203` → `runApprovalTimeouts` (`approvals.functions.ts:799`) | PARTIAL | a11y (HR) | Button "Run timeout check now" but toast "Approval sweep completed" (`:113`); page gated by `isHrAdmin` (`:50,123`) (ISS-10, ISS-22) |
| F-ADM-05 | `data-retention.tsx` → `RetentionScreen.tsx`; `retention.functions.ts:23` (`settings.manage`) | PARTIAL | real-db-retention | Admin-only cannot reach it (nav) |
| F-ADM-06 | `go-live.tsx` → `GoLiveScreen.tsx:136` | UNVERIFIED | unit go-live | — |
| F-ADM-07 | `0082:64-78`, `0084:39-58` | PARTIAL | real-db-fnf-second-person | Admin role lacks `payroll.publish`/`fnf.settle` (`0068:143-147`, `permissions.ts:129-135`) vs `spec.md` §4.3; no second HR seeded |
| F-LIFE-01 | Alumni nav `nav.ts:194-201,359-366`; guard `route.tsx:36-44`; expiry cron `alumni-expiry.ts` | PARTIAL | unit alumni-window; real-db-alumni | `/my-documents` is a dead link for alumni (ISS-13); seeded window 180 days vs D6 90 (C-1) |
| F-LIFE-02 | `approvals.functions.ts:1665-1672` (join and exit bounds); DB 0030 | UNVERIFIED | none | — |
| F-LIFE-03 | `getNavForRole` union `nav.ts:355-399` | UNVERIFIED | unit multi-role | No multi-role persona |
| F-SYS-01 | `/api/public/cron/approval-timeouts`; final stage never times out (`chain-flow.server.ts:310`, `chains.functions.ts:187`); stuck HR stage `chain-flow.server.ts:151-153,273-285` | PARTIAL | unit approval-chain | A stuck HR stage notifies `hr_admin` users, never `admin` (ISS-15) |

### Conflict C-10 (admin navigation): confirmed

- **Spec:** `spec.md:275` gives Admin roles & access, organization, notifications, integrations, data retention, system
  health and audit log.
- **Code:** `nav.ts:175` gives `admin: [...BASE, ADMIN_ACCESS, ADMIN_AUDIT, ADMIN_GO_LIVE]`, and `canReachPath` derives
  reachability from that nav (`nav.ts:454-465`, deny-by-default `:547-548`). So an admin-only user is redirected to `/home`
  from `/settings/organization`, `/data-retention` and `/system-health` (`route.tsx:52-54`).
- **Page gates:** even if those routes were reachable, `settings_.organization.tsx:55,113` and `system-health.tsx:50,123`
  gate on `isHrAdmin`, which requires `people.edit` (`data.ts:424-426`), a permission admin does not hold.
- **Server side:** admin is allowed (`settings.manage` in `company.functions.ts:48-50` and `retention.functions.ts:23`;
  `system.health` in `0068:146`).
- **Integrations:** no integrations screen exists.

## Seed vs schema (`scripts/seed-company.ts`)

**Tables written** (both modes): `company_profile`, `attendance_codes`, `teams`, `employees`, `manager_teams`, `user_roles`,
`salary_rules`, `leave_rules`, `approval_chains`, `approval_chain_stages`, `company_holidays`, `leave_balances`,
`leave_requests`, `leave_request_events`, `attendance_entries`, `fnf_settings`, `clearance_checkpoints_catalog`,
`fnf_settlements`, `fnf_clearances`, `payroll_runs` and `payslips`. Source: SQL mode `:2041-2470` and client mode
`:2560-2892`.

**Role model.** Seeded roles are `hr_admin`, `manager`, `team_lead` and `employee` (`:364`, `:415-1048`). This matches
`app_role` and `src/lib/roles.ts:1`. No `admin` role is seeded and there is no second HR user (FACT-1). Chain stages use
`hr_admin` (`:1231`).

**Defects:**

- **Client mode, `user_roles`.** The upsert at `:2726-2732` has no `onConflict: "user_id,role"`. On a fresh DB the first
  `auth.admin.createUser` (`:2639-2645`) fires `handle_new_user`. Because `user_roles` is empty, the trigger takes the
  bootstrap branch and inserts `(user_id, 'hr_admin')` (`0022:13-36`). The upsert then hits `UNIQUE (user_id, role)`
  (`0000_attendance_phase1.sql:35-40`), failing with "duplicate key value violates unique constraint
  user_roles_user_id_role_key" (orchestrator-verified). SQL mode is correct: `ON CONFLICT (user_id, role) DO NOTHING`
  (`:2167-2173`).
- **Both modes, payslips.** The June 2026 run is inserted already `published` (`:1978-1990`, client `:2884-2888`, SQL
  `:2321`), then its payslip is inserted (`:2889-2892`, SQL `:2327-2329`). `trg_payslips_finalized_guard` refuses this with
  "Cannot add payslips to a finalized payroll run." (`0082:119-122,145-147`). The seeded payslips also omit the NOT NULL
  `deductions` column (orchestrator-verified).
- **Client mode, re-run.** GoTrue's "already been registered" is not matched by the `"already registered"` /
  `"duplicate"` check (`:2646-2649`, `:2654-2657`; orchestrator-verified). `manager_teams` (`:2720-2723`) and other upserts
  across `:2564-2891` lack `onConflict` targets. SQL mode uses `ON CONFLICT (manager_employee_id, team_id)` (`:2163`).
  Re-upserting the published run would also meet the immutability triggers (`0082:37-40`, 0012). This is static analysis
  only.
- **SQL mode creates no `auth.users`** (`:2478-2527`, orchestrator fact), so no persona can sign in after `--sql`.

**Left empty, though flows need it:**

| Gap | Flows affected |
|---|---|
| `employee_documents` | F-EMP-13, F-HR-13 |
| `assets`, `asset_assignments` | F-HR-15 |
| `issued_letters` (templates come from 0093) | F-EMP-13, F-HR-14 |
| `reimbursement_claims` (categories come from 0096) | F-EMP-14, F-HR-16 |
| `employee_tax_declarations`, `payroll_ytd_accumulators` | F-EMP-12, TDS |
| `onboarding_tasks`; `employees.probation_end_date` is never set | F-TL-09, F-HR-19, F-MGR-08 |
| `work_sessions`, `work_breaks` | Work Hours, comp-off |
| `comp_off_credits` | F-EMP-09 |
| `notifications` | F-EMP-16 |
| `employee_salary_history` | — |
| `teams.department` | F-HR-01 |
| Bank fields (0047) | Statutory exports |
| A second location or location holidays (all employees default to HO) | F-HR-20 |
| Only one payroll run, covering only Harish Pillai | F-EMP-11 for other employees |

**Data conflicts:** `alumni_portal_days: 180` (`:1718`) against D6's 90 days (C-1). The seed's `designation` field
(`:379`) has no column to land in.

## Issue inventory (static; severity per Q-05 proposal)

| ID | Severity | Category | Issue | Evidence |
|---|---|---|---|---|
| ISS-01 | blocker | data/seed | Client-mode `user_roles` upsert collides with the bootstrap trigger row | `scripts/seed-company.ts:2726-2732`; `0022:13-36`; `0000:35-40` |
| ISS-02 | blocker | data/seed | Payslips inserted into a run that is already published; NOT NULL `deductions` missing | `seed-company.ts:1978-1990,2884-2892,2321-2329`; `0082:119-122,145-147` |
| ISS-03 | major | data/seed | Seed is not idempotent: GoTrue error text not matched, upserts without `onConflict`, published run re-upserted | `seed-company.ts:2646-2649,2720-2723,2884-2888` |
| ISS-04 | major | data/seed | SQL mode seeds no auth users | `seed-company.ts:2478-2527` |
| ISS-05 | major | data/seed | No admin-only user and no second HR/Admin user, so publish and F&F settle cannot complete | FACT-1; `0082:73-78`; `0084:52-56` |
| ISS-06 | minor | documentation divergence | Alumni window 180 days vs D6 90 days | `seed-company.ts:1718` vs `spec.md:402` |
| ISS-07 | major | data/seed | Seed leaves Phase-6 and other flow data empty (list above) | Table lists above |
| ISS-08 | minor | data/seed | Seed `designation` is never persisted; no column exists | `seed-company.ts:379`; `letters.server.ts:80` |
| ISS-09 | major | permission/security | Seed target precedence: `LOVABLE_DB_MIGRATION_URL` beats `DATABASE_URL`, client mode uses `SUPABASE_URL`/`VITE_SUPABASE_URL`, and Bun auto-loads `.env` (hosted project) | `seed-company.ts:2479-2480,2529` |
| ISS-10 | major | permission | C-10: admin cannot reach settings, data retention or system health; pages also gate on `isHrAdmin`; no integrations UI | `nav.ts:175,454-465,547`; `settings_.organization.tsx:55,113`; `system-health.tsx:50,123`; `data.ts:424-426` |
| ISS-11 | major | permission | `admin` holds no self-service permissions, unlike spec §4.3, yet its nav lists every BASE item | `permissions.ts:129-135`; `0068:143-147`; `nav.ts:175`; server-side effect UNVERIFIED |
| ISS-12 | major | permission | `admin` lacks `fnf.settle`, unlike spec §4.3, so it cannot act as the F&F second person. *Orchestrator correction: admin does hold `payroll.publish` (`0082:18`, confirmed in live `role_permissions`).* | `0068:143-147`; `0082:18`; `0084:49-51` |
| ISS-13 | major | functional | Alumni nav shows "My Documents", but the guard allows only `/home`, `/my-payslips`, `/profile`, so the link redirects and exit letters are unreachable | `nav.ts:198,363`; `route.tsx:36-44` |
| ISS-14 | minor | permission/security | Privileged idle timeout keyed on `people.edit`, so an admin-only session never times out | `AppShell.tsx:135-144`; `security.ts:8` |
| ISS-15 | major | functional | A stuck HR stage notifies `hr_admin` users (possibly the requester), never `admin`; chain stages can only route to `hr_admin` | `chain-flow.server.ts:151-153,273-285` vs `spec.md` §5.1 |
| ISS-16 | minor | architectural | Two `primaryRole` functions with different semantics (admin rank 0, default `employee` vs `null`) | `nav.ts:49-60` vs `roles.ts:47-52` |
| ISS-17 | major (fresh environments) | security | On an empty `user_roles`, `/auth` offers sign-up and the first sign-up becomes `hr_admin` | `auth.tsx:49-55,93-114`; `0022:13-39` |
| ISS-18 | minor | functional | Eleven unwired server functions (asset history and salary history among them) | APIs section |
| ISS-19 | minor | functional | Directory has no department filter; `teams.department` unseeded; department helper unused | `employees.tsx:39-51`; `departments.ts:67`; `0043:2` |
| ISS-20 | minor | functional | Probation reminder goes to the reporting manager or team lead, not the manager | `onboarding-checklist.server.ts:156-164` |
| ISS-21 | minor | copy | Legacy product names in page titles and the logo fallback | `home.tsx:16,22`; `approvals.tsx:26`; `policies.tsx:20`; `settings_.organization.tsx:33`; `system-health.tsx:36`; `CompanyLogoSection.tsx:150` |
| ISS-22 | minor | copy | Jargon and verb mismatch: "blockers" (`onboard.tsx:360`); "Approval Sweeps"/"Sweeping..."/"Approval sweep completed" against the button "Run timeout check now" | `system-health.tsx:113,150,202-203` |
| ISS-23 | cosmetic | design-system/a11y | Decorative pulses (one ignores reduced motion) | `shift-status-badge.tsx:23`; `requests.tsx:286` (no `motion-safe`); `system-health.tsx:174`; `TimelineDialog.tsx:156` |
| ISS-24 | minor | page states | Queries with no loading/error handling (runtime UNVERIFIED) | `mark.tsx:93,106`; `LeaveRequestSheet.tsx` (5 queries, 0 states); `CockpitHome.tsx` (11 queries, no `QueryState`); `SkipLevelSection.tsx`; `HrWorkHoursDashboard.tsx` (9 queries, 1 `QueryState`); `NotifyDialog.tsx`; `ShiftPolicyPanel.tsx`; `system-health.tsx:102-104,150` (`cronRuns.length` shows 0 while loading) |
| ISS-25 | minor | responsiveness | Raw `<table>` with no scroll wrapper in the same file (parent wrapper UNVERIFIED) | `ExitPolicyPanel.tsx:338`; `LeaveRulesPanel.tsx:136`; `DocumentTable.tsx:25`; `EmployeesTable.tsx:71`; `TeamsSection.tsx:36`; `HolidayDialogs.tsx:159`; `ProbationPanel.tsx:91`; `TaskTable.tsx:39`; `ClaimsTable.tsx:25`; `EmailTemplatesTab.tsx:117`; `chains.tsx:249`; `codes.tsx:175`; `holidays.tsx:353`; `locations.tsx:121`; `my-payslips.tsx:207`; `onboard.tsx:411`; `requests.tsx:181` |
| ISS-26 | minor | design-system | 338 hard-coded Tailwind palette classes in `.tsx`; CONTEXT allows them only in `StatusChip` and alert inks. Inline hex values also appear. | Highest counts: `DbHealthTab.tsx` 18, `AttentionPanel.tsx` 10, `TimelineDialog.tsx` 9, `ImpactDialog.tsx` 9, `DashboardKpis.tsx` 8, `PerformanceTab.tsx` 8, `SettlementDialog.tsx` 7. Inline hex: `LeaveRequestSheet.tsx:356` (`#fff`), `codes.tsx:77`. Rule: `CONTEXT.md:268-272,290` |
| ISS-27 | cosmetic | design-system | `shadow-xs` on in-page tab buttons; prohibited shadcn `Badge` in profile | `system-health.tsx:144,159,171`; `profile.tsx` (imports `components/ui/badge`); `CONTEXT.md:240,258` |
| ISS-28 | minor | test debt | `tests/a11y/landing.spec.ts` scans `/`, which now redirects to `/auth`; every E2E and a11y spec runs on mocks | `landing.spec.ts:8`; `index.tsx:12`; `playwright-fixtures.ts:51` |
| ISS-29 | minor | test debt | `bun run lint` exits 1: ESLint lints the orchestrator's `logs/*.ts`; two hook-dependency warnings remain (stale-closure risk) | lint output; `useApprovalsActions.ts:96,152` |
| ISS-30 | cosmetic | debt | `node_modules/@typesafe-ai/sdk` is still installed, though it is absent from `package.json` and `bun.lock`; `tests/unit/typesafe-opportunities.test.ts` keeps an AI-era name | `ls node_modules/@typesafe-ai` → `sdk` |
| ISS-31 | minor | documentation divergence | FACT-2 is stale (all 0000–0098 objects now present); the flow count is 70, not 74; many `spec.md` §2/§3 line references are stale after the refactor (routes are now ≤539 lines) | `requirements.md:59`; `wc -l src/routes/_authenticated/*.tsx` |

Re-verified as already fixed (not issues):

- S5: `src/lib/templates.functions.ts:29,65,103` call `requirePermission`.
- S6: `src/lib/payroll.functions.ts:1972-1985` applies the alumni window.
- AI removal: no `typesafe`, "Automated" or "smart" text remains in `src/` or `package.json`.
- Second-person publish and F&F are enforced in SQL (`0082`, `0084`).

## Technical debt

| Item | Location | Impact | Suggested action |
|---|---|---|---|
| Seed client mode is not idempotent and breaks on a clean DB | `scripts/seed-company.ts:2560-2892` | No reproducible test baseline | Add `onConflict` targets; insert the run as draft, add payslips (with `deductions`), then set the status with service-role-safe SQL |
| Navigation reachability is derived from nav lists | `nav.ts:454-548` | Every missing nav item is also a URL denial | One permission-driven table (`spec.md` §4.1 item 5) |
| `isHrAdmin` page gates | 6 routes (APIs/Auth sections) | Admin-only users are locked out | Gate on the specific permission |
| Unwired server functions | APIs section | Dead code; missing history UIs | Wire them or delete them |
| Mock-only E2E | `tests/fixtures/*` | No real-data assurance | Seeded suites (REQ-002) |

## Incomplete implementations

- No integrations settings screen, although the spec lists one (`spec.md:275`).
- Salary revision history and asset assignment history exist on the server but are not exposed in the UI (ISS-18).
- No employee comp-off claim action (F-EMP-09).
- CSP still allows `'unsafe-inline'` (`src/server.ts:90`, TODO).

## Duplicated logic

- `primaryRole` in `src/lib/nav.ts:57` and `src/lib/roles.ts:50`.
- Check-in paths: `punchAttendance` (`approvals.functions.ts:1636`) and the unused `checkInWorkSession`
  (`worktime.functions.ts:353`).
- Single and range leave submit: `submitLeaveRequest` is unused, `submitLeaveRequestRange` is used
  (`approvals.functions.ts:500,525`).

## Architectural inconsistencies

- The role model is still `hr_admin` + `admin` in code and seed, while the spec targets `hr` + `admin` (C-4). Chain stages
  route only to `hr_admin` (`chain-flow.server.ts:151`).
- TS and SQL permissions agree (`permissions.ts:129-135` = `0068:143-147`), but both diverge from `spec.md` §4.3 for
  `admin`.
- `canReachPath` is called without `isSettledAlumni` (`route.tsx:52`); the alumni rule is a separate hard-coded list
  (`route.tsx:36`) that disagrees with the alumni nav.

## Security concerns

- Bootstrap sign-up grants `hr_admin` to the first account when `user_roles` is empty (`0022:13-39`, `auth.tsx:93-114`).
  This matters for freshly reset local stacks.
- The seed can target the hosted project through env precedence and Bun's automatic `.env` loading
  (`seed-company.ts:2479-2480,2529`).
- An admin-only session never hits the privileged idle timeout (`AppShell.tsx:135-144`).
- `.env` exists in the project root; its contents were not read.
- Playwright failure artifacts (traces, screenshots) may capture salary and identifier fields
  (`playwright.config.ts:35-37`).
