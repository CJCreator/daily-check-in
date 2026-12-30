# CheckInDaily onboarding map

This reference maps the repository layout, runtime entry points, data model, and local commands.
It targets `main` at commit `5357788` (2026-12-30).
Claims sourced only from markdown documents are marked _(docs)_.

Read [AGENTS.md](../../AGENTS.md) first for deployment and migration rules.
Companion documents: [CONVENTIONS.md](CONVENTIONS.md) (coding rules) and [RISKS.md](RISKS.md) (known risks).

## 1. What it is

CheckInDaily is an HR system for Indian companies.
It handles daily attendance, leave with multi-stage approvals, monthly payroll with PF, ESI, PT, and TDS, full-and-final settlement on exit, documents, assets, letters, and reimbursements.
Each deployment serves one company.
Money is in INR and time is in IST.

## 2. Stack and versions

| Piece                                 | Version                                                                                              | Source                                                |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| Runtime, package manager, test runner | Bun 1.3.8 (pinned in CI)                                                                             | `.github/workflows/ci.yml:37`                         |
| App framework                         | TanStack Start 1.168.60, TanStack Router 1.170.41 (exact pins)                                       | `package.json:60-61`                                  |
| UI                                    | React 19, Tailwind CSS 4, Radix UI components (shadcn `new-york` style), lucide icons, sonner toasts | `package.json`, `components.json:3`                   |
| Data fetching                         | TanStack Query 5                                                                                     | `package.json:59`                                     |
| Validation                            | zod 3                                                                                                | `package.json:73`                                     |
| Bundler and server                    | Vite 8.1.5, Nitro `3.0.260603-beta` (Vercel preset), `rolldown` pinned by override                   | `package.json:42,90,95`, `vite.config.ts:9,45-50`     |
| Database, auth, files                 | Supabase (Postgres, Auth, Storage, `pg_cron`), `@supabase/supabase-js` 2                             | `package.json:57`                                     |
| Migrations                            | Hand-written SQL applied by `scripts/migrate-supabase.ts` via the `postgres` driver                  | `package.json:91`, `scripts/migrate-supabase.ts:1-17` |
| Language                              | TypeScript 5.8, strict mode, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`                | `tsconfig.json`                                       |
| Tests                                 | `bun test` (unit, integration, perf), Playwright (e2e, a11y, quality, mobile, visual), fast-check    | `package.json:16-25`, `playwright.config.ts`          |

This app does not use Next.js.
Server code runs as TanStack Start server functions.
Nitro bundles them into Vercel functions in the `sin1` (Singapore) region, near the Supabase project (`vite.config.ts:45-50`).
Removed packages and files include `date-fns`, `drizzle-kit` (commit `19223e5`), `PerformanceTab.tsx`, `src/lib/telemetry.ts` (commit `dea69ac`), and `.scratch/` (deleted in this cleanup).

## 3. Folder map

```text
src/
  routes/                  File-based pages (TanStack Router)
    __root.tsx             HTML shell, theme script, <Toaster />, <LiveAnnouncer />
    _authenticated/        Signed-in pages; route.tsx is the auth, role, and two-step guard
    api/public/            HTTP endpoints: health.ts, document-link.ts, and cron/* (11 job routes)
  features/<area>/         Area UI: PascalCase components, useX hooks, and optional *.functions.ts
  components/              App shell and shared UI; components/ui/ holds shadcn components
  lib/                     173 flat files for core logic (naming shows runtime target):
    x.functions.ts         Server functions called by the browser (createServerFn)
    x.server.ts            Server-only logic (service-role DB access, payroll, notifications)
    x.queries.ts           Browser TanStack Query definitions (read-only Supabase reads)
    x.ts                   Pure logic shared by browser and server
  integrations/supabase/   Browser client, service-role client, auth middleware, cron auth, DB types
  router.tsx               Router and shared QueryClient
  start.ts                 Global request middleware
  server.ts                Custom server entry and security headers
drizzle/migrations/        171 SQL files, applied by hand; authoritative schema
scripts/                   Migrate, seed, backup, restore, DR drill, cron-secret sync, e2e helpers
tests/
  unit/                    270 files (in-memory fake database)
  integration/             54 files (real Postgres)
  e2e/                     17 files (Playwright)
  a11y/                    3 files (Playwright accessibility)
  quality/                 2 files (Playwright quality checks)
  visual/                  31 files (local screenshot baselines)
  perf/                    3 files
  fixtures/                10 files (test-db, seed, auth fixtures)
  types/                   1 file
docs/
  adr/                     31 ADRs plus index docs/adr/README.md
  runbooks/                3 files: admin-recovery.md, backup-and-restore.md, local-e2e.md
  onboarding/              ONBOARDING.md, CONVENTIONS.md, RISKS.md
```

`.scratch/` was deleted in this cleanup.
`.swarm/` is local only and ignored by git.

Key shared helpers in `src/lib/`:

- `src/lib/fetch-all.ts`: `fetchAll` pages PostgREST queries past the 1,000-row cap. It is re-exported by `src/lib/fetch-all.server.ts` and `src/lib/server-utils.server.ts:10`.
- `src/lib/home-bootstrap.ts`: `loadHomeBootstrap` calls the `home_bootstrap` RPC (migration `0156`) to seed Home query caches in one read (`src/lib/home-bootstrap.ts:201,242`).
- `src/lib/server-utils.server.ts`: shared `admin()` service-role client helper (`:21`), plus re-exports of `fetchAll` (`:10`) and `dbError` (`:11`).
- `src/lib/user-message.ts`: `dbError` (`:152`) turns database errors into fixed, user-safe messages.
- `src/lib/friendly-error.ts`: `toastError` (`:86`) displays safe browser error toasts.

Largest files in `src/lib/` (line counts at `5357788`):

- `src/lib/payroll.server.ts`: 3,220 lines
- `src/lib/approvals.functions.ts`: 2,876 lines
- `src/lib/fnf.server.ts`: 2,262 lines
- `src/lib/employee.functions.ts`: 2,043 lines
- `src/lib/payroll.ts`: 1,794 lines
- `src/lib/leave-balance.server.ts`: 1,711 lines

## 4. Entry points

| File                                            | Responsibility                                                                                                                                                                                                                                                 |
| ----------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/router.tsx:9-26`                           | Builds the router and shared `QueryClient` (60 s stale time, 1 retry, `defaultPreload: "intent"`).                                                                                                                                                             |
| `src/start.ts:32-34`                            | Registers global `requestMiddleware`: `errorMiddleware` and `csrfMiddleware`.                                                                                                                                                                                  |
| `src/server.ts:95-97,105,110-128`               | Sets security headers (HSTS, `X-Frame-Options: DENY`, report-only CSP with `'unsafe-inline'`) and returns a readable 500 response.                                                                                                                             |
| `src/routes/__root.tsx:103,216-217`             | Defines root `Route`; mounts `<Toaster />` and `<LiveAnnouncer />`.                                                                                                                                                                                            |
| `src/routes/_authenticated/route.tsx:43,50-117` | Client-only gate (`ssr: false`) for signed-in pages because auth sessions live in `localStorage`. `beforeLoad` redirects signed-out users to `/auth`, HR and Admin without two-step sign-in to `/mfa`, and exited staff to alumni routes via `src/lib/nav.ts`. |
| `src/lib/nav.ts:537`                            | `NAV_ROUTES` registry for header navigation, hubs, command palette, and route guards.                                                                                                                                                                          |
| `src/lib/mfa.server.ts:14`                      | `requireTwoStepSession` verifies `aal2` on sensitive server actions for HR and Admin.                                                                                                                                                                          |
| `src/routeTree.gen.ts`                          | Generated by TanStack Router. Do not edit by hand.                                                                                                                                                                                                             |

## 5. Request flow: submit and approve a leave request

Submitting a request:

1. **Page.** `src/routes/_authenticated/requests.tsx:94-111` loads the user, codes, balances, employees, comp-off credits, and requests with `useQuery`.
2. **Form.** `src/components/leave/LeaveRequestSheet.tsx:100` filters codes where `requires_approval && !archived`. Line `132` calls `submitLeaveRequestRange` with `useServerFn`.
3. **Auth header.** `src/integrations/supabase/auth-attacher.ts:12` adds `Authorization: Bearer <token>` from the browser session.
4. **Server function.** `submitLeaveRequestRange` (`src/lib/approvals.functions.ts:643`) wraps `createServerFn({ method: "POST" }).middleware([requireSupabaseAuth]).validator(...)`.
5. **Authentication.** `requireSupabaseAuth` (`src/integrations/supabase/auth-middleware.ts:38`) verifies the token and puts a user-scoped Supabase client (subject to row-level security) in `context.supabase`.
6. **Validation.** `submitLeaveRequestRangeCore` (`src/lib/approvals.functions.ts:135`) loads the caller row and roles, rejects exited or archived staff, and validates dates and balance.
7. **Database writes.** `admin()` (`src/lib/approvals.functions.ts:70`) returns the service-role client (bypasses row-level security). It inserts `leave_requests`, events, and attendance rows, then sends notifications. On partial failure, compensating deletes run (`src/lib/approvals.functions.ts:578-589`). This is not a database transaction.
8. **Client update.** `LeaveRequestSheet.tsx:241-245` invalidates the `requests`, `entries`, `leave-balances`, and `home-bootstrap` query caches.

Approving a request:

- `decide` (`src/lib/leave-approval.server.ts:254`) runs TypeScript checks, then calls `callTransition` (`:453`), which calls `client.rpc("transition_request", ...)` (`src/lib/chain-flow.server.ts:63`).
- The latest `transition_request` definition is `drizzle/migrations/0141_require_aal2_sensitive_rpcs.sql:291`. On final approval, it writes the attendance row and debits `used_days` via `lock_leave_balance` (`:633`).
- Skip-level overrides use the TypeScript compare-and-swap balance debit `debitBalanceChecked` (`src/lib/leave-approval.server.ts:174,922`).

Core access pattern: browser reads go directly to Supabase under row-level security.
Every write runs through a server function that checks permission with the user client (`requirePermission` or `requireOrgPermission` in `src/lib/authz.server.ts:29,61`), then writes with the service-role client or a `SECURITY DEFINER` database function.

## 6. Data model

The schema source of truth is `drizzle/migrations/`:

- **File count:** 171 SQL files.
- **Highest migration:** `0156_home_bootstrap.sql`. Next number: **`0157`**.
- **Duplicate numbers:** `0065` through `0082` have 2 files each. `SQUASHED_SYNC_MIGRATIONS` skips 17 files (`scripts/migrate-supabase.ts:19-52`). `0077_scope_reference_table_reads.sql` is re-ordered after `0095` (`scripts/migrate-supabase.ts:56-63`).
- **Missing numbers:** `0119`, `0150`, `0151`, `0155`.
- **Tables:** 78 unique `CREATE TABLE` names.
- **Generated types:** `src/integrations/supabase/types.ts` is regenerated through migration `0154` and updated for `0156` (`home_bootstrap`).
- **Deployment note:** migrations `0149`, `0152`, `0153`, `0154`, and `0156` may not be applied in production yet. Check with `bun run db:migrate:prod:check`.

| Area                | Main tables (created in)                                                                                                                                                                                                                                                                                  |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Identity and access | `user_roles`, `app_role` enum (`0000_attendance_phase1.sql:2,35`); `permissions`, `role_permissions`, `can()` (`0068_permissions_catalogue.sql:11,27,153`)                                                                                                                                                |
| People              | `employees`, `teams`, `manager_teams` (`0000_attendance_phase1.sql:5-46`); `company_profile` (`0018_customization_surface_expansion.sql:13`); `locations` (`0095_locations_holiday_calendars.sql:16`)                                                                                                     |
| Attendance          | `attendance_codes`, `attendance_entries` (`0000_attendance_phase1.sql:57,72`); `work_sessions` (`0025_work_sessions_and_shift_settings.sql:31`); `work_breaks` (`0026_work_breaks.sql:1`); `overtime_requests` (`0124_overtime_approval.sql:19`)                                                          |
| Leave               | `approval_chains`, `leave_requests` (`0003_leave_approval_workflow.sql:2,20`); `leave_rules` (`0018_customization_surface_expansion.sql:95`); `leave_balances` (`0039_leave_balance_composite_key_and_accrual_idempotency.sql`); `comp_off_credits` (`0040_comp_off_credit_dedup_and_target_code.sql:10`) |
| Payroll and tax     | `salary_rules`, `payroll_runs`, `payslips` (`0004_payroll_and_payslips.sql:15,40,83`); `employee_tax_declarations` (`0050_income_tax_and_tds_engine.sql:21`); `payroll_owners` (`0123_owner_override.sql:25`); `bank_detail_changes` (`0120_bank_detail_change.sql:24`)                                   |
| Exit                | `fnf_settlements`, `fnf_clearances` (`0019_fnf_settlement_and_offboarding.sql:65,99`)                                                                                                                                                                                                                     |
| Other modules       | Reimbursements (`0096_reimbursements.sql`), documents (`0090_employee_documents.sql`), assets (`0091_asset_register.sql`), letters (`0093_hr_letters.sql`), onboarding (`0094_onboarding_checklist.sql`), privacy requests (`0137_pii_retention_and_data_requests.sql`)                                   |
| Audit and ops       | Append-only `audit_logs` (`0029_audit_logs_perf_indexes_pii_column_grants.sql:16`, guard in `0097_audit_logs_append_only.sql`); `app_config` (`0039_...sql:92`); `cron_secrets` (`0008_approval_timeout_cron.sql:6`); `cron_job_runs` (`0012_operational_readiness.sql:64`)                               |

Database security controls:

- Row-level security is enabled on every table created outside `DO` blocks in migrations.
- Direct browser table writes are revoked except marking notifications read (`0103_grant_matrix_as_code.sql:4-6`).
- Sensitive RPCs require `aal2` for HR and Admin (`0141_require_aal2_sensitive_rpcs.sql:36-61`).
- Finalized payroll rows are frozen by triggers (`0082_payroll_finalized_immutable.sql:92,145,174`).
- The last admin cannot be removed (`0082_last_admin_guard_unified.sql:113-254`).

Scheduled jobs:

- **11 HTTP cron routes** in `src/routes/api/public/cron/`: `alumni-expiry`, `approval-timeouts`, `compoff-expiry`, `document-expiry`, `fnf-overdue`, `leave-accrual`, `leave-rollover`, `offboarding-advance`, `probation-review`, `retention`, and `work-sessions`.
- **2 other public HTTP routes** in `src/routes/api/public/`: `health.ts` and `document-link.ts`.
- **1 SQL-only `pg_cron` job**: `purge-stale-bulk-uploads` (`0017_cron_and_storage_hardening.sql:82-87`).
- `trigger_scheduled_route(job, path)` (`0116_scheduled_route_timeout.sql:10-66`) calls the HTTP routes with a per-job Bearer token from `cron_secrets`. `src/integrations/supabase/cron-auth.ts` validates tokens with a timing-safe compare.
- Leave accrual runs daily with a day-1 guard (`0118_leave_accrual_daily_schedule.sql:28`). Comp-off expiry was added in `0144_compoff_expiry_cron.sql:16`.

Storage buckets (`scripts/migrate-supabase.ts:40-42`):

- `branding` (public).
- `employee-documents` (private, 3 MB limit) and `payslips` (private, 10 MB limit; policy functions control access).

## 7. Where leave types live

Leave types are configured as data rather than code:

- `attendance_codes` stores the short code, label, color, `payroll_treatment`, `requires_approval`, `day_weight`, and `is_encashable` (`src/lib/attendance.ts:14-21`, `src/routes/_authenticated/codes.tsx`).
- `leave_rules` stores `monthly_allowance`, `annual_quota`, `max_carry_forward`, `requires_balance_check`, `policy_warning_threshold`, `sandwich_rule_enabled`, and optional `team_id` overrides (`src/lib/leave-balance.server.ts:763-805`). Design record: `docs/adr/0019-generalized-leave-type-allowances-and-earned-comp-off.md` _(docs)_.
- Monthly accrual credits a code only when `monthly_allowance > 0` (`src/lib/leave-balance.server.ts:906`). Quota-only rules require opening balances from `src/routes/_authenticated/balances-import.tsx`.
- An employee with no balance row for a code falls back to `rule.cl_monthly_allowance` in payroll (`src/lib/payroll-inputs.server.ts:133-137`, `src/lib/payroll.ts:1363-1372`).
- Known hardcoded spots: `LOP_CONVERTED_SHORT_CODES` (`src/lib/leave-approval.server.ts:162`), `casual_leave_days` and `"Casual Leave"` (`src/lib/payroll.ts:628,1611,1740`), `["CL", "SL", "AL", "UL", "HCL"]` (`src/lib/worktime.ts:908`), and `ABSENT_CODES` (`src/lib/hr-reports.ts:448`).

## 8. External services and secrets

| Variable                                             | Purpose                                           | Read in                                                                    |
| ---------------------------------------------------- | ------------------------------------------------- | -------------------------------------------------------------------------- |
| `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`           | Server-side user-scoped client                    | `src/integrations/supabase/auth-middleware.ts`                             |
| `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY` | Browser client (shipped to clients)               | `src/integrations/supabase/client.ts`                                      |
| `SUPABASE_SERVICE_ROLE_KEY`                          | Service-role client (server only, bypasses RLS)   | `src/integrations/supabase/client.server.ts:41`                            |
| `DATABASE_URL`                                       | Migrations, seeding, and cron-secret sync scripts | `scripts/migrate-supabase.ts:261`                                          |
| `CRON_SECRET`, `CRON_SECRET_PREVIOUS`                | Cron route authentication with rotation           | `src/integrations/supabase/cron-auth.ts`, `src/lib/cron-job.server.ts:287` |
| `CRON_HEARTBEAT_URL`                                 | Dead-man heartbeat URL per job                    | `src/lib/cron-job.server.ts:165-172`                                       |
| `ZOHO_CLIQ_WEBHOOK_URL`                              | Chat notifications (off when unset)               | `src/lib/notify.server.ts:64`                                              |
| `APP_URL`                                            | Redirect origin validation in production          | `src/lib/security.ts:179-205`                                              |
| `TEST_DATABASE_URL`                                  | Empty throwaway Postgres for integration tests    | `tests/integration/skip-guard.ts:8-13`                                     |
| Backup secrets                                       | Nightly encrypted backup workflow                 | `.github/workflows/backup.yml`                                             |

See `.env.example` for the full list.
Production values live in Vercel project settings and git-ignored `.env.production` (used only by `db:migrate:prod`).

## 9. Install, run, test, build, and deploy

```sh
bun install --frozen-lockfile
cp .env.example .env
bun run dev                   # http://localhost:8080
```

| Task                            | Command                                                         | Requirements                                                                                                           |
| ------------------------------- | --------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Typecheck app and tests         | `bun run typecheck`, `bun run typecheck:tests`                  | None                                                                                                                   |
| Lint                            | `bun run lint`                                                  | None                                                                                                                   |
| Unit tests                      | `bun run test:unit`                                             | None (uses `tests/fixtures/test-db.ts`)                                                                                |
| Integration and perf            | `bun run test:integration`, `bun run test:perf`                 | Empty Postgres in `TEST_DATABASE_URL`. Skips locally when unset; fails in CI (`tests/integration/skip-guard.ts:8-13`). |
| Browser tests                   | `bun run test:e2e`, `bun run test:a11y`, `bun run test:quality` | Mocked Supabase responses in Playwright (`playwright.config.ts`) or local stack (`docs/runbooks/local-e2e.md`).        |
| Visual snapshots (local only)   | `bun run test:visual`, `bun run test:visual:update`             | Local fonts (`tests/visual/`)                                                                                          |
| Quarantine project (local only) | `bunx playwright test --project=quarantine`                     | Runs `@flaky` and `@quarantine` specs (`playwright.config.ts:84-87`)                                                   |
| Coverage (local only)           | `bun run test:coverage`                                         | Runs `scripts/check-coverage.ts`                                                                                       |
| Build and budgets               | `bun run build`, `bun run test:budgets`                         | None                                                                                                                   |
| Seed demo data                  | `bun run seed`                                                  | Local database (`ALLOW_SEED=1` required outside localhost)                                                             |

CI (`.github/workflows/ci.yml`) runs 4 jobs on pushes to `main` and pull requests:

1. `check`: `lint`, `typecheck`, `typecheck:tests`, `test:unit`, `build`, and `test:budgets`.
2. `database-tests`: `test:integration` and `test:perf` against `supabase/postgres:17.6.1.178`.
3. `browser-tests`: `bunx playwright test --project=e2e-chromium --project=mobile`.
4. `ci-passed`: requires all 3 jobs above to succeed.

Local-only checks are `test:coverage`, `test:visual`, and the `quarantine` Playwright project.

Deploy rules:

- Merging to `main` deploys to production on Vercel. Other branches create preview URLs _(docs: AGENTS.md, README.md)_.
- Pushing code never modifies the database. Run migrations separately:

```sh
bun run db:migrate:prod:check   # dry run: lists pending migrations and checks job health
bun run db:migrate:prod         # applies pending migrations using .env.production
```
