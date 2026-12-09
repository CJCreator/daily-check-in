# CheckInDaily onboarding map

What this app is, where things live, and how a click turns into a database row.
Written 2026-12-09 against `main` at `1fb19ab`. Every claim points at a file and line; where a
claim comes only from a markdown doc rather than code it is marked _(docs)_.

Companion files: [CONVENTIONS.md](CONVENTIONS.md) (rules to follow when changing code) and
[RISKS.md](RISKS.md) (things that will bite you).

---

## 1. What it is

An HR system for Indian companies: daily attendance and punch clock, leave with multi-stage
approvals, monthly payroll with PF/ESI/PT/TDS, full-and-final settlement on exit, documents,
assets, letters and reimbursements. One company per deployment. Money is INR, time is IST.

## 2. Stack and versions

| Piece | Version | Where |
|---|---|---|
| Runtime, package manager, test runner | Bun 1.3.8 (pinned in CI) | `.github/workflows/ci.yml:32` |
| App framework | TanStack Start 1.168.60, TanStack Router 1.170.41 (exact pins) | `package.json:58-59` |
| UI | React 19, Tailwind CSS 4, Radix primitives (shadcn "new-york" style), lucide icons, sonner toasts | `package.json:43-72`, `components.json:3` |
| Data fetching | TanStack Query 5 | `package.json:57` |
| Validation | zod 3 | `package.json:72` |
| Bundler / server | Vite 8.1.5, Nitro `3.0.260603-beta` (Vercel preset), rolldown pinned by override | `package.json:39-42,90,95`, `vite.config.ts:9,43-53` |
| Database, auth, files | Supabase (Postgres + Auth + Storage + pg_cron), `@supabase/supabase-js` 2 | `package.json:55` |
| Migrations | Hand-written SQL, applied by `scripts/migrate-supabase.ts` (uses the `postgres` driver) | `scripts/migrate-supabase.ts:1-17` |
| Language | TypeScript 5.8, strict, plus `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes` | `tsconfig.json` |
| Tests | `bun test` (unit/integration/perf), Playwright (e2e, a11y, mobile), fast-check | `package.json:15-25`, `playwright.config.ts` |

Not Next.js. Server code runs as TanStack Start "server functions", bundled by Nitro into Vercel
functions in the `sin1` (Singapore) region, close to the Supabase project (`vite.config.ts:43-53`).

## 3. Folder map

```
src/
  routes/                  file-based pages (TanStack Router)
    __root.tsx             HTML shell, theme script, <Toaster/>, LiveAnnouncer
    _authenticated/        every signed-in page; route.tsx is the login/role/2-step guard
    api/public/            plain HTTP endpoints: health.ts, document-link.ts, cron/* (11 job routes)
  features/<area>/         UI for one area: PascalCase components, useX hooks, sometimes *.functions.ts
  components/              app shell and shared pieces; components/ui = shadcn primitives
  lib/                     ~166 flat files, the real logic. Naming tells you where it runs:
    x.functions.ts         server functions the browser calls (createServerFn)
    x.server.ts            server-only logic (service-role DB access, payroll engine, notifications)
    x.queries.ts           browser-side TanStack Query definitions (read-only Supabase reads)
    x.ts                   pure logic shared by both sides (payroll math, attendance rules, dates)
  integrations/supabase/   browser client, service-role client, auth middleware, cron auth, generated DB types
  router.tsx, start.ts, server.ts   app entry points (see section 4)
drizzle/migrations/        NNNN_name.sql, applied by hand. The real schema lives here.
scripts/                   migrate, seed, backup/restore/DR drill, cron-secret sync, e2e helpers
tests/                     unit/ (185 files), integration/ (real Postgres), perf/, e2e/, a11y/, fixtures/
docs/adr/                  31 decision records; docs/runbooks/ admin recovery, backup, local e2e
.scratch/                  old planning notes (tracked, stale); .swarm/ (local only, not in git)
```

Biggest files, where most of the business logic sits: `src/lib/payroll.server.ts` (3,049 lines),
`src/lib/approvals.functions.ts` (2,416), `src/lib/fnf.server.ts` (2,186),
`src/lib/employee.functions.ts` (1,847), `src/lib/payroll.ts` (1,787),
`src/lib/leave-balance.server.ts` (1,504).

## 4. Entry points

| File | What it does |
|---|---|
| `src/router.tsx:5-30` | Builds the router and the shared QueryClient (60 s stale time, 1 retry, no refetch on focus, preload on hover). |
| `src/start.ts:32-35` | Registers global middleware: attach the user's login token to every server-function call, error handling, CSRF check. |
| `src/server.ts:105-128` | Custom server entry: security headers (HSTS, frame deny, CSP in report-only mode) and a readable 500 page. |
| `src/routes/__root.tsx:104` | Root route; mounts `<Toaster/>` and the theme script. |
| `src/routes/_authenticated/route.tsx:51-119` | The gate for every signed-in page: no session goes to `/auth`; HR/Admin without two-step sign-in go to `/mfa`; exited staff go to alumni pages; role guard via `src/lib/nav.ts`. Client-only (`ssr: false`, line 44) because the session lives in localStorage. |
| `src/lib/nav.ts:106` | `NAV_ROUTES`: one registry for header, hubs, command palette and role guard. |
| `src/routeTree.gen.ts` | Generated by TanStack Router. Never edit by hand. |

## 5. How a request flows: "submit a leave request"

1. **Page.** `src/routes/_authenticated/requests.tsx` reads the signed-in user, codes and balances
   with `useQuery` (lines 79-90) and opens the leave sheet.
2. **Form.** `src/components/leave/LeaveRequestSheet.tsx` lists codes that need approval and are not
   archived (line 94), then calls the server function through `useServerFn` (line 126).
3. **Token attached.** `src/integrations/supabase/auth-attacher.ts:7-14` adds
   `Authorization: Bearer <token>` from the browser session.
4. **Server function.** `submitLeaveRequestRange` in `src/lib/approvals.functions.ts:603-643`:
   `createServerFn({ method: "POST" }).middleware([requireSupabaseAuth]).validator(...)`.
5. **Who is calling.** `requireSupabaseAuth` (`src/integrations/supabase/auth-middleware.ts:38`)
   verifies the token and puts a user-scoped Supabase client (row-level security applies) in
   `context.supabase`.
6. **Business rules.** `submitLeaveRequestRangeCore` (`src/lib/approvals.functions.ts:124`) loads the
   caller's employee row and roles, refuses exited or archived staff, checks dates and balance.
7. **Database work.** Uses the service-role client (`admin()`, `src/lib/approvals.functions.ts:68-79`),
   which bypasses row-level security, to insert `leave_requests`, events and attendance rows and to
   send notifications. A failure part-way is undone by hand-written compensating deletes
   (lines 544-559), not a database transaction.
8. **Back in the browser.** Invalidates the `requests`, `entries` and `leave-balances` caches and
   shows a toast (`LeaveRequestSheet.tsx:214-232`).

Approving a request: `decide` (`src/lib/leave-approval.server.ts:250`) runs the TypeScript checks,
then calls the database function `transition_request` (`src/lib/leave-approval.server.ts:434`, via
`src/lib/chain-flow.server.ts:58`). That function (latest body in
`drizzle/migrations/0141_require_aal2_sensitive_rpcs.sql:291`) moves the request through its approval
stages and, on final approval, writes the attendance row and adds to the balance's `used_days`
through `lock_leave_balance` (same file, lines 619-637). The only TypeScript balance debit is the
skip-level override (`src/lib/leave-approval.server.ts:877`).

**The pattern in one line:** browser reads go straight to Supabase under row-level security;
every write goes through a server function, which checks permission with the user's client
(`requirePermission`/`requireOrgPermission`, `src/lib/authz.server.ts:29,61`), then does the work
with the service-role client or a `SECURITY DEFINER` database function.

## 6. Data model

The source of truth is the SQL in `drizzle/migrations/`. `drizzle/schema.ts` is a one-line stub,
and the generated types in `src/integrations/supabase/types.ts` (last regenerated 2026-11-25) lack
the tables added from about migration 0120 onward (see RISKS.md).

| Area | Main tables (created in) |
|---|---|
| Identity and access | `user_roles` + `app_role` enum (`0000_attendance_phase1.sql:2,35`); `permissions`, `role_permissions` and the `can(permission, employee)` function (`0068_permissions_catalogue.sql:11,27,153`) |
| People | `employees`, `teams`, `manager_teams` (`0000_attendance_phase1.sql:5-46`); `company_profile` (`0018_customization_surface_expansion.sql:13`); `locations` (`0095_locations_holiday_calendars.sql:16`) |
| Attendance | `attendance_codes`, `attendance_entries` (`0000_attendance_phase1.sql:57,72`); `work_sessions` (`0025_work_sessions_and_shift_settings.sql:31`); `work_breaks` (`0026_work_breaks.sql:1`); `overtime_requests` (`0124_overtime_approval.sql:19`) |
| Leave | `approval_chains`, `leave_requests` (`0003_leave_approval_workflow.sql:2,20`); `leave_rules` (`0018_customization_surface_expansion.sql:95`); `leave_balances` keyed by employee + code + year (`0039_leave_balance_composite_key_and_accrual_idempotency.sql`); `comp_off_credits` (`0040_comp_off_credit_dedup_and_target_code.sql:10`) |
| Payroll and tax | `salary_rules`, `payroll_runs`, `payslips` (`0004_payroll_and_payslips.sql:15,40,83`); `employee_tax_declarations` (`0050_income_tax_and_tds_engine.sql:21`); `payroll_owners` (`0123_owner_override.sql:25`); `bank_detail_changes` (`0120_bank_detail_change.sql:24`) |
| Exit | `fnf_settlements`, `fnf_clearances` (`0019_fnf_settlement_and_offboarding.sql:65,99`) |
| Other | reimbursements (`0096_reimbursements.sql`), documents (`0090_employee_documents.sql`), assets (`0091_asset_register.sql`), letters (`0093_hr_letters.sql`), onboarding (`0094_onboarding_checklist.sql`), privacy requests (`0137_pii_retention_and_data_requests.sql`) |
| Audit and ops | `audit_logs`, append-only (`0029_...sql:16`, guard in `0097_audit_logs_append_only.sql`); `app_config` (`0039_...sql:92`); `cron_secrets` (`0008_approval_timeout_cron.sql:6`); `cron_job_runs` (`0012_operational_readiness.sql:64`) |

**Leave types are data, not code.** A leave type is a row in `attendance_codes` (short code,
label, colour, `payroll_treatment`, `requires_approval`, `day_weight`, `is_encashable`) plus a row
in `leave_rules` (monthly allowance or annual quota, carry-forward cap, balance check, sandwich
rule, optional team override). Design: `docs/adr/0019-generalized-leave-type-allowances-and-earned-comp-off.md` _(docs)_.

**Security in the database.**
- Row-level security is enabled on every table created in the migrations (text search of
  `CREATE TABLE` vs `ENABLE ROW LEVEL SECURITY`; tables created inside `DO` blocks were not checked).
- Browsers can no longer write to tables directly; `0103_grant_matrix_as_code.sql:4-6` revoked it,
  leaving only "mark notification read".
- Two-step sign-in (`aal2`) is required inside sensitive database functions for HR and Admin
  (`0141_require_aal2_sensitive_rpcs.sql:36-61`).
- Finalized payroll is frozen by triggers (`0082_payroll_finalized_immutable.sql:92,145,174`).
- The last admin cannot be removed (`0082_last_admin_guard_unified.sql:113-254`).

**Scheduled jobs.** pg_cron calls `trigger_scheduled_route(job, path)`
(`0116_scheduled_route_timeout.sql:10-66`), which POSTs to `/api/public/cron/<job>` with a per-job
Bearer token from `cron_secrets`. Twelve jobs, including leave accrual (daily with a day-1 guard,
`0118_leave_accrual_daily_schedule.sql:28`), year-end rollover, hourly work-session sweep, approval
timeouts, document expiry, F&F overdue and comp-off expiry (`0144_compoff_expiry_cron.sql:16`).
The app side checks the token with a timing-safe compare (`src/integrations/supabase/cron-auth.ts`).

**Storage buckets.** `branding` (public), `payslips` and `employee-documents` (private, 10 MB,
policy functions decide who reads) (`scripts/migrate-supabase.ts:39-43`).

## 7. External services and secrets

| Name | Used for | Read in |
|---|---|---|
| `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` | Server-side user-scoped client | `src/integrations/supabase/auth-middleware.ts` |
| `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY` | Browser client (the only values shipped to browsers) | `src/integrations/supabase/client.ts` |
| `SUPABASE_SERVICE_ROLE_KEY` | Service-role client that bypasses row-level security; server only | `src/integrations/supabase/client.server.ts:53` |
| `DATABASE_URL` | Migrations, seeding, cron-secret sync (scripts only) | `scripts/migrate-supabase.ts:261` |
| `CRON_SECRET`, `CRON_SECRET_PREVIOUS` | Token for scheduled-job routes, with rotation | `src/integrations/supabase/cron-auth.ts` |
| `CRON_HEARTBEAT_URL` | Dead-man pings (Healthchecks-style) per job | `src/lib/cron-job.server.ts:159-166` |
| `ZOHO_CLIQ_WEBHOOK_URL` | Chat notifications; silently off if unset | `src/lib/notify.server.ts:63-64` |
| `APP_URL` | Safe redirect checks in production | `src/lib/security.ts:179-205` |
| `TEST_DATABASE_URL` | Integration tests (empty throwaway Postgres) | `tests/integration/skip-guard.ts` |
| Backup secrets (7) | Nightly encrypted backup in GitHub Actions | `.github/workflows/backup.yml` |

Full list with comments: `.env.example`. Production values live in Vercel project settings and in
`.env.production` (git-ignored, used only by `db:migrate:prod`).

## 8. Install, run, test, build, deploy

```sh
bun install --frozen-lockfile
cp .env.example .env          # fill in Supabase values
bun run dev                   # http://localhost:8080
```

| Task | Command | Needs |
|---|---|---|
| Type check app / tests | `bun run typecheck` / `bun run typecheck:tests` | nothing |
| Lint | `bun run lint` | nothing |
| Unit tests | `bun run test:unit` | nothing (in-memory fake database, `tests/fixtures/test-db.ts`) |
| Integration + perf | `bun run test:integration`, `bun run test:perf` | `TEST_DATABASE_URL` to an EMPTY Postgres (replays all migrations). Skips locally without it, fails in CI (`tests/integration/skip-guard.ts:9-18`) |
| Browser tests | `bun run test:e2e`, `bun run test:a11y` | Docker + Supabase CLI; follow `docs/runbooks/local-e2e.md` _(docs)_ |
| Build | `bun run build`, then `bun run test:budgets` for bundle size | nothing |
| Seed a demo company | `bun run seed` (localhost only unless `ALLOW_SEED=1`) | local database |

**CI** (`.github/workflows/ci.yml`): on every push to `main` and every pull request it runs lint,
typecheck, typecheck:tests, unit tests, build and budgets, plus integration and perf tests against
a Supabase Postgres container.

**Deploy.** Merging to `main` deploys to production on Vercel; other branches get preview URLs
_(docs: AGENTS.md, README.md)_. The database is separate:

```sh
bun run db:migrate:prod:check   # dry run: lists pending files, checks scheduled-job health
bun run db:migrate:prod         # applies pending migrations (reads .env.production)
```

Pushing code never changes the database. Code must work both before and after its migration runs
(the house pattern is shown in CONVENTIONS.md).

---

## 9. Where the planned change starts: adding a new leave type

**Short answer: it is mostly a settings job, not a code job.** HR can add a leave type in the app
today. Code changes are only needed for the gaps listed in step 3 (and a non-standard half-day weight, step 1).

### Step 1: create the leave code (Codes screen, HR only)

Screen `src/routes/_authenticated/codes.tsx` calls `saveAttendanceCode`
(`src/lib/codes.functions.ts:43`), which needs the `policies.manage` permission and writes an audit entry.

| Field | What to choose | Why |
|---|---|---|
| Short code | Up to 10 characters, e.g. `BL`. Pick carefully. | It cannot be renamed once any attendance or request uses it (`src/lib/codes.functions.ts:93-111`). |
| Requires approval | **On** | The leave form only lists codes that need approval (`src/components/leave/LeaveRequestSheet.tsx:94`). |
| Payroll treatment | `leave_deduction` for paid leave from a balance; `unpaid_loss_of_pay` for unpaid | Allowed values: `src/lib/attendance.ts:14-19`. |
| Encashable | As per policy | Feeds leave encashment at exit. The screen shows it only once migration 0128 is applied (`src/routes/_authenticated/codes.tsx:95`). |

The half-day weight (`day_weight`) is **not** on the Codes screen or in `saveAttendanceCode`. A new
code gets the database default. If the new leave needs a non-standard half-day weight, that is a
small code change (add the field to `codePayloadSchema`, `src/lib/codes.functions.ts:28-41`, and the screen).

### Step 2: add its leave rule, then make sure everyone has a balance

Panel `src/components/policies/LeaveRulesPanel.tsx` on `/policies`. Set the monthly allowance or
annual quota, carry-forward cap, "requires balance check" and the sandwich rule. Add team overrides
if teams differ.

How balances actually get filled:
- **Monthly accrual** (scheduled job, day 1 of each month IST) credits every active employee for
  every code that has a rule, **but only if the monthly allowance is above zero**
  (`src/lib/leave-balance.server.ts:754-768`). The annual quota is only a ceiling on those credits.
  A type added mid-month gets its first credit on the next 1st; earlier months are not back-filled.
- **A rule with only an annual quota (monthly allowance 0) is never credited by the job.** Load
  opening balances through the Balances import screen (`src/routes/_authenticated/balances-import.tsx`).
- A balance row is also created the first time someone requests or is approved for the leave
  (`getOrInitializeLeaveBalance`, `src/lib/leave-balance.server.ts:155`), but with nothing earned.

**Why this matters for pay.** Payroll charges each leave type against that employee's balance row
for it. An employee with **no balance row** for the new code falls back to the general monthly
allowance from salary rules (`src/lib/payroll-inputs.server.ts:128-131`, `src/lib/payroll.ts:1357-1366`),
so the new leave quietly borrows the Casual Leave allowance. This happens when HR marks the new code
directly on attendance for someone who has never accrued or requested it.

### Step 3: decide whether you need code changes

| If you want... | Change | Where |
|---|---|---|
| Overdrawing the new leave to turn into loss of pay instead of being refused | Today only `CL` does this, from a hard-coded list. Better: add a flag on `leave_rules` (new migration `0145_...`) and read it, keeping `CL` as the default when the column is missing. | `src/lib/leave-approval.server.ts:152-158` |
| The new leave to show in the timekeeping summary's "leave used" counts | Replace the hard-coded list `["CL","SL","AL","UL","HCL"]` with a check on `payroll_treatment` | `src/lib/worktime.ts:891` |
| Its own line on the payslip and payroll export | Today every `leave_deduction` code is summed under "Casual Leave" | `src/lib/payroll.ts:627,1602,1731` |
| Unpaid leave counted as absence in HR reports | Add it to `ABSENT_CODES` or switch that to `payroll_treatment` | `src/lib/hr-reports.ts:448` |

If you change code, the tests to extend first are `tests/unit/wp4-leave-engine.test.ts`,
`tests/unit/leave-balance.test.ts`, `tests/unit/payroll.test.ts` and
`tests/unit/half-day-balance.test.ts`. The last one is a source-scan test: it fails if the
leave-weighting code moves out of `src/lib/payroll-inputs.server.ts`.

### Step 4: try it on a copy before production

On a seeded local database, create the code and rule, submit and approve a request, run a draft
payroll, and check the payslip and balance. Things to confirm on that run:
- the balance after the next accrual (job: `src/routes/api/public/cron/leave-accrual.ts`);
- what payroll does for someone with no balance row (see step 2);
- whether the new type should be encashable at exit.

Compliance _(general rule, not from the repo; confirm with your CA)_: if this is maternity leave,
the Maternity Benefit Act gives 26 weeks paid, and ESI-covered staff are paid by ESIC rather than
payroll. Decide that before choosing the payroll treatment.
