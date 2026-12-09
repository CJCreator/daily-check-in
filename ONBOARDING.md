# CheckInDaily — onboarding map

Indian HR, attendance, leave and payroll app. Mapped 2026-12-09 at commit `1fb19ab` (`main`).
Line refs are `path:line`. Anything marked **(unverified)** came from reading only, not from running or opening every file.

**Checks run for this map:** `bun run typecheck` passed. `bun test tests/unit` passed 2,418 of 2,418 (124 s on this PC). `bun run lint` did **not** finish locally (timed out once, then ran out of memory, see risk R9). Build, database tests and browser tests were not run, because they need Docker or a database.

---

## 1. Stack and versions

It is **not Next.js.** It is TanStack Start on Vite, served by Nitro, deployed on Vercel.

| Piece                     | Version (installed)                                                                           | Where                                         |
| ------------------------- | --------------------------------------------------------------------------------------------- | --------------------------------------------- |
| Runtime / package manager | Bun 1.3.8                                                                                     | `.github/workflows/ci.yml:32`, `README.md:47` |
| App framework             | TanStack Start 1.168.60, Router 1.170.41 (exact pins)                                         | `package.json`                                |
| UI                        | React 19, Tailwind v4, Radix + shadcn-style `src/components/ui`                               | `components.json`, `src/styles.css`           |
| Data fetching             | TanStack Query 5.108.x                                                                        | `src/router.tsx:9-12`                         |
| Build / server            | Vite 8.1.5, Nitro `3.0.260603-beta` (preset `vercel`, region `sin1`)                          | `vite.config.ts`                              |
| Database / auth / files   | Supabase (Postgres 17, Auth, Storage), supabase-js 2.119.x                                    | `src/integrations/supabase/`                  |
| Validation                | Hand-written validators (163 uses); zod in only ~12 files                                     | `src/lib/*.functions.ts`                      |
| Tests                     | `bun test` (unit/integration/perf), Playwright (e2e/a11y), fast-check (6 property-test files) | `package.json`, `playwright.config.ts`        |

TypeScript is very strict: `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noPropertyAccessFromIndexSignature` (`tsconfig.json`). Path alias `@/*` points to `src/*`.
`bunfig.toml` refuses packages less than 24 hours old (supply-chain guard). It also preloads `tests/fixtures/isolate-env.ts`, which strips the real Supabase keys during tests.

## 2. Folder map

| Folder                       | What lives there                                                                                                                                                                 |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/routes/`                | File-based pages. `_authenticated/` holds ~38 logged-in pages behind one guard; `api/public/` holds health, cron and the document-link endpoints. Rules: `src/routes/README.md`. |
| `src/features/<domain>/`     | 26 domain folders (approvals, payroll, offboarding, …) with UI components, hooks and helpers. Layout varies: some flat, some with `components/` and `hooks/` subfolders.         |
| `src/lib/`                   | ~190 flat files holding most business logic. **The suffix tells you where the code runs** (section 4).                                                                           |
| `src/components/`            | App shell (`AppShell.tsx`), shared widgets, query state helpers (`QueryState`, `QueryErrorState`, `QueryEmptyState`), and `ui/` primitives.                                      |
| `src/integrations/supabase/` | Browser client `client.ts`, master-key server client `client.server.ts`, auth middleware, cron auth, generated `types.ts`.                                                       |
| `drizzle/migrations/`        | **The real database schema**: 163 raw SQL files. `drizzle/schema.ts` is blank; ignore drizzle-kit.                                                                               |
| `scripts/`                   | Migrate, seed, backup/restore, disaster-recovery drill, cron-secret sync, CI budget checks.                                                                                      |
| `tests/`                     | `unit/` (185), `integration/` (50, some need a real DB), `perf/`, `e2e/` (numbered journeys), `a11y/`, `fixtures/`.                                                              |
| `docs/adr/`                  | 31 decision records. Read the one for your domain before changing it.                                                                                                            |
| `docs/runbooks/`             | Admin recovery, backup and restore, local e2e.                                                                                                                                   |
| `.scratch/` (tracked)        | Old audit notes. `.swarm/` (ignored) holds agent release plans and notes; see section 10.                                                                                        |

## 3. Entry points

- `src/server.ts`: custom server entry. Wraps TanStack's handler, turns swallowed 500s into an HTML error page, and adds security headers (CSP is **report-only** with `'unsafe-inline'`).
- `src/start.ts`: global middleware.
  - Browser side, `attachSupabaseAuth` adds `Authorization: Bearer <token>` to every server-function call (`src/integrations/supabase/auth-attacher.ts`).
  - Server side, `errorMiddleware` and `csrfMiddleware` run (CSRF applies to server functions only).
- `src/router.tsx`: QueryClient defaults (staleTime 60 s, gcTime 10 min, retry 1, no refetch on focus); preload on hover/intent.
- `src/routes/__root.tsx`: root layout, `QueryClientProvider`, `<Toaster/>`.
- `src/routes/_authenticated/route.tsx`: the logged-in guard. It is client-only (`ssr:false`). In order it checks: legacy redirects; that you are signed in (`meQuery`); two-step sign-in for HR/Admin (`src/lib/mfa.ts:35`); the alumni branch; and role-based redirects.
- `src/routeTree.gen.ts`: **generated, never edit.**

## 4. How a request flows

Two paths exist side by side:

**Reads (simple):** page → `useQuery(xQuery)` from `src/lib/<topic>.queries.ts` → **browser Supabase client** → Postgres row-level security decides what you see. No server code involved.
Example: `src/routes/_authenticated/requests.tsx:96` → `src/lib/attendance.queries.ts` (`leave_requests` paged by `fetchAll`).

**Writes and sensitive reads:** page → feature hook (`useMutation` + `useServerFn`) → `createServerFn` in `src/lib/<topic>.functions.ts` → `.middleware([requireSupabaseAuth])` builds a per-user Supabase client and verifies the token (`src/integrations/supabase/auth-middleware.ts:38`) → input validator → permission check (`requirePermission`, `src/lib/authz.server.ts:29`, which calls the DB function `can()`) → logic in `<topic>.server.ts` → either the **user's client** (row-level rules apply) or the **master-key client** `supabaseAdmin` (`src/integrations/supabase/client.server.ts`, bypasses row-level rules) → response → the hook invalidates query keys and shows a sonner toast.

Worked example, apply for leave:
`src/components/leave/LeaveRequestSheet.tsx:126` → `submitLeaveRequestRange` (`src/lib/approvals.functions.ts:603`) → `requireSupabaseAuth` → business checks (`approvals.functions.ts:136-159`) → writes via `admin()` (master key) → returns `{ok, requestIds}` → invalidates `["requests"]`, `["entries"]`, `["leave-balances"]` (`LeaveRequestSheet.tsx:214-216`).
Approving goes the other way: `decideLeaveRequest` (`approvals.functions.ts:670`) → `src/lib/leave-approval.server.ts` → DB function `transition_request` using the **user's** client, so the database enforces who may approve.

**Server-only code must stay out of the browser bundle.** `*.functions.ts` files ship to the client, so they load their `.server` partner lazily with `await import("@/lib/x.server")` (`approvals.functions.ts:81-83`). Vite blocks client imports of server-only files (`vite.config.ts`).

**Scheduled jobs:** Supabase `pg_cron` → `trigger_scheduled_route()` → HTTPS POST to `/api/public/cron/<job>` (11 jobs in `src/routes/api/public/cron/`) → `cronRoute` (`src/lib/cron-job.server.ts:344`) → bearer secret compared in constant time against `CRON_SECRET` or `CRON_SECRET_PREVIOUS` (`src/integrations/supabase/cron-auth.ts`). Runs are logged to `cron_job_runs`. There are **no Supabase edge functions.** `.github/workflows/cron.yml` is a manual fallback only.

## 5. Auth and roles

- Sessions live in browser localStorage, not cookies (`src/integrations/supabase/client.ts`). Self sign-up is closed; HR invites people (`docs/runbooks/admin-recovery.md`).
- Roles: `employee`, `team_lead`, `manager`, `hr_admin`, `admin` (`src/lib/roles.ts:1`). Scopes: self, team, managed, org (`src/lib/permissions.ts`).
- The permission catalogue in `src/lib/permissions.ts` mirrors migration `0068_permissions_catalogue.sql`; `tests/unit/permissions-matrix.test.ts` keeps them in step.
- Two-step sign-in (TOTP) is required for HR/Admin:
  - In the UI: `src/lib/mfa.ts:35`, `src/routes/mfa.tsx`.
  - On the server: `requireTwoStepSession` (`src/lib/mfa.server.ts:14`).
  - In the database: `require_aal2_for_privileged()` on six payroll/approval functions (migration 0141).

## 6. Data model

Defined only in `drizzle/migrations/*.sql`. Key tables by area:

| Area              | Tables (first migration)                                                                                                                                                                                         |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Org               | `employees`, `teams`, `user_roles`, `manager_teams` (0000); `company_profile`, `leave_rules` (0018); `employee_salary_history` (0048); `locations` (0095); `payroll_owners` (0123)                               |
| Attendance        | `attendance_codes`, `attendance_entries` (0000); `work_shift_settings`, `work_sessions` (0025); `work_breaks` (0026); `work_session_corrections`, `work_patterns` (0049); `overtime_requests` (0124)             |
| Leave & approvals | `approval_chains`, `approval_chain_stages`, `leave_requests`, `leave_request_events` (0003); `leave_balances` (0012/0014); `leave_accrual_log` (0039); `comp_off_credits` (0040)                                 |
| Holidays          | `company_holidays` (0012/0014), holiday calendars per location (0095)                                                                                                                                            |
| Payroll           | `salary_rules`, `payroll_runs`, `payroll_run_overrides`, `payslips` (0004); `payroll_ytd_accumulators` (0050); `payment_batches` (0121); `payroll_one_time_lines` (0122); PT by state (0125); EPF ceiling (0138) |
| Tax               | `employee_tax_declarations` (0050); two-tier verification (0112); `employee_previous_employer_income` (0126)                                                                                                     |
| Exit / F&F        | `fnf_settings`, `clearance_checkpoints_catalog`, `fnf_settlements`, `fnf_clearances` (0019); atomic finalize (0127); withdraw/rehire (0130); no self-settle (0140)                                               |
| Documents etc.    | documents (0090), assets (0091), letters (0093), onboarding checklist (0094), reimbursements (0096, rules 0136), `secure_document_links` (0131), `bank_detail_changes` (0120)                                    |
| System            | `notifications` (0005), `audit_logs` (0029, append-only 0097), `cron_secrets` (0008), `cron_job_runs` (0012/0014), `app_config` (0039), retention (0092), privacy/data requests (0137)                           |

How the database protects data:

- Row-level security is on every table (from `0000_attendance_phase1.sql`). It is set-based via `accessible_employee_ids()` (0064) and uses the `can(perm, employee)` permission function (0068–0071).
- Browser writes are revoked on ~35 tables (0103). The only direct browser write left is `notifications.read_at`; everything else goes through server functions.
- Finalized payroll cannot be changed, and publishing needs a second person (0082, 0087). F&F also needs a second person (0084).
- `audit_logs` rejects updates and deletes (0097).

**Money is stored and computed in rupees as JS numbers**, rounded with `round2` (`src/lib/fnf.ts:135`). It is not held in paise.

## 7. External services and secrets

| Service                            | Use                                                                                               | Code                                                            |
| ---------------------------------- | ------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| Supabase Auth / Postgres / Storage | Everything. Storage buckets `payslips`, `employee-documents`, `branding`                          | `src/integrations/supabase/*`, `scripts/migrate-supabase.ts`    |
| Supabase `pg_cron` + `pg_net`      | The real scheduler (11 jobs, all UTC)                                                             | migrations 0017, 0039, 0057, 0090, 0092, 0094, 0118, 0139, 0144 |
| Vercel                             | Hosting; push to `main` = production deploy                                                       | `vite.config.ts`, `AGENTS.md`                                   |
| Zoho Cliq                          | Webhook alerts (approval waiting, payroll ready)                                                  | `src/lib/notify.server.ts`                                      |
| Healthchecks.io                    | Dead-man's-switch ping after each cron run                                                        | `src/lib/cron-job.server.ts:128-166`                            |
| Email                              | **No mail provider.** Only Supabase Auth invite emails; in-app notifications otherwise (ADR-0008) | `src/lib/notify-email.functions.ts`                             |
| Second Supabase project            | Encrypted nightly backups to private bucket `complete-backups`                                    | `.github/workflows/backup.yml`, `scripts/backup-db.ts`          |

Env vars are listed in `.env.example`. Only `VITE_*` values reach the browser; the service-role key, `DATABASE_URL`, `CRON_SECRET` and webhook URLs are server-only. **Missing from `.env.example`:** `BACKUP_*`, `RESTORE_STORAGE_*`, `RESTORE_ALLOW_REMOTE_*`, `DRILL_STORAGE_URL`, `SEED_DEMO_PASSWORD`, `E2E_LOCAL_STACK`, `CRON_HEARTBEAT_URL_<JOB>`.
A real `.env.production` (production database URL) sits in the repo folder. It is git-ignored (`.gitignore`) and is what `db:migrate:prod` reads.

## 8. Install, run, test, build, deploy

Run these in Git Bash, not PowerShell (`&&`, `cp` and `VAR=… cmd` are bash syntax).

```sh
bun install --frozen-lockfile
cp .env.example .env            # fill Supabase values
bun run dev                     # http://localhost:8080

bun run typecheck               # passes
bun run test:unit               # no DB needed; 2,418 tests
bun run lint                    # see risk R9 on Windows
bun run build                   # NITRO_PRESET defaults to vercel

# Real-database tests: throwaway Postgres on 54329, never your dev DB
docker run -d --name kiro-test-pg -e POSTGRES_PASSWORD=postgres -p 54329:5432 supabase/postgres:17.6.1.178
TEST_DATABASE_URL=... bun run test:integration   # recreate the container between runs

# Browser tests: Docker + Supabase CLI, see docs/runbooks/local-e2e.md
supabase start && bun run e2e:rebuild && bun run e2e:seed && bun run e2e:preflight
bun run test:e2e
```

**Deploy:**

- **Code:** merge to `main`. Vercel deploys it to production automatically.
- **Database:** applied by hand, separately:
  1. `bun run db:migrate:prod:check` is a dry run that also reports cron health.
  2. `bun run db:migrate:prod` applies the migrations.
  3. After rotating `CRON_SECRET`, run `bun run cron:sync-secrets:prod`.

**CI** (`.github/workflows/ci.yml`, runs on every PR and push to `main`):

- `check`: lint, typecheck, typecheck:tests, unit tests, build, bundle budgets.
- `database-tests`: integration and perf tests against a Postgres service container.
- **No e2e, a11y or coverage gate runs in CI.**

## 9. Risks and surprises (most serious first)

**R1. Production database may be behind `main`.**

- `main` contains migrations up to 0144. The release plan (`.swarm/release-plan.md`, ignored) says 0117–0142 were to be applied by hand on release night, and gives an order: everyone with HR/Admin enrolled in two-step **before** 0141, and 0142 applied **before** deploying the code.
- Nothing in the repo records whether that happened (unverified; needs `db:migrate:prod:check`).
- Some code has "not ready" fallbacks (`src/lib/reimbursements.functions.ts:14-15`), but not all of it does.

**R2. Editing an applied migration re-runs it on production.**

- The migrator tracks files by a SHA-256 of their bytes (`scripts/migrate-supabase.ts:86-89`), so one changed byte (even a trailing newline) makes a file look new.
- 17 duplicate "squashed" files are kept out only by a hand-kept skip list (`scripts/migrate-supabase.ts:19`). `scripts/build-prod-catch-up.ts` keeps a different, shorter copy of that list.
- Ordering is plain filename sort plus a special case that moves 0077 (`migrate-supabase.ts:54-58`). Numbers 0065–0082 each exist twice, and 0119 is deliberately unused.

**R3. Generated database types are stale.**

- `src/integrations/supabase/types.ts` lacks every table from 0120 on (`bank_detail_changes`, `payment_batches`, `overtime_requests`, `secure_document_links`, `data_requests`, …) and still lists the dropped `payout_batches` and `demo_requests`.
- This is why code casts to `UntypedDb` (`src/lib/reimbursements.functions.ts:88`): typos in column names on new tables are not caught.

**R4. CI misses whole test layers.**

- e2e, accessibility, phone layouts and the 90%-coverage gate on money modules (`scripts/check-coverage.ts`) only run on a developer machine.
- The release notes say the browser suites were never fully run (Docker hung).
- `tests/README.md` describes CI jobs that don't exist.

**R5. The master key is used widely.**

- About 55 `src/lib` files use `supabaseAdmin`, which bypasses row-level rules, so the permission check in each handler is the only guard.
- Spot-checks found no hole: `profile.functions.ts` reads only the caller's own row, and `regularization.functions.ts` files the request through the user's client. Not every file was read.
- Two permission styles coexist: `requirePermission`/`can()` (current) and the older `has_role` RPC (`src/lib/bulk-salaries.functions.ts:83`, `bulk-onboarding`, `notify-email`).

**R6. Local-setup trap.** `admin()` in `src/lib/approvals.functions.ts:65` silently falls back to the user's own client when `SUPABASE_SERVICE_ROLE_KEY` is missing. Browser writes are revoked (0103), so leave submission then fails with a confusing permission error instead of "server key missing".

**R7. "Current month" uses the device clock.** `src/lib/month.ts:4-10` (`currentMonthKey`) uses local time, not India time, unlike `src/lib/timezone.ts:6`. It is used in `AppShell.tsx`, `CockpitHome.tsx` and `HrReportsView.tsx`. Low impact for users in India.

**R8. Outdated or risky dependencies** (`bun outdated`).

- Nitro is pinned to a **beta** build (`3.0.260603-beta`; an RC exists).
- TanStack Start and Router are exact-pinned a minor version behind.
- Major versions are behind on zod (3 → 4), TypeScript (5.9 → 7), ESLint (9 → 10), lucide-react (0.575 → 1.x), `@vitejs/plugin-react` (5 → 6) and `postgres` (3 → 4). None of these are urgent.

**R9. Lint doesn't finish on this PC.**

- `bun run lint` timed out at 5 minutes, then crashed out of memory.
- `eslint.config.js:10-20` ignores `.claude` but **not `.vercel/`**, which holds a 12 MB local build output. That is the likely cause (unverified).
- CI is unaffected, because it starts from a clean checkout.

**R10. Leftover agent worktrees.** `.claude/worktrees/agent-a43769a5332bf5d06` and `agent-af819c171a6e1c636` exist on disk but are not in `git worktree list`. Their contents were not checked.

**R11. Docs that contradict the code.**

- `README.md:125-127` links to `docs/SEEDED-ONBOARDING-GUIDE.md`, `docs/PRODUCT-GUIDE.md` and `docs/PROJECT-DOCUMENTATION.md`; none of them exist.
- `docs/runbooks/local-e2e.md` points at `tests/e2e-seeded`, which also doesn't exist.
- `docs/ci-budgets.md` says 250 KB; the code allows 320 KB (`scripts/check-budgets.ts:30-32`).
- `cron.yml` says 10 jobs; there are 11.
- `.env.example` uses a different Postgres image tag from CI.

**R12. Smaller items.**

- Very large files: `payroll.server.ts` (3,049 lines), `approvals.functions.ts` (2,416), `fnf.server.ts` (2,186), `employee.functions.ts` (1,847).
- Query keys are mixed: about 94 use the `queryKeys` factory and about 137 are written out by hand.
- Backups have no alert except GitHub's failure email, and are pruned by hand.
- `public/_headers` is a Netlify format that Vercel probably ignores (unverified).
- Not checked: whether the TRUNCATE protection on `audit_logs` is real (0097's header claims it), and the modules that appear untested (`cron-runs.server`, `email-templates`, `exportReportXlsx`, `override-rules`), which was matched by filename only.

## 10. Where the planned change should start

Nothing in the tracked repo, open issues or branches names a planned change. The ignored `.swarm/release-plan.md` (2026-12-01) is the latest written plan, and its open items are:

1. **Confirm the production database state first.** `bun run db:migrate:prod:check` is a dry run that lists pending migrations and cron health. It connects to production, so get a yes first. Anything you build depends on whether 0117–0144 are live.
2. **Regenerate `src/integrations/supabase/types.ts`** from the migrated schema (listed as a post-release step and still not done). Then remove the `UntypedDb` casts in the files you touch.
3. The remaining owner/HR release steps: two-step enrolment, PT slabs, Healthchecks per job, re-drafting payroll and F&F drafts. See `.swarm/release-plan.md` "After".

For any **new feature**, start in this order:

1. New migration `drizzle/migrations/0145_<name>.sql`. Never edit an applied one (R2). Enable row-level security, revoke browser writes, and add permission rows if needed (with `src/lib/permissions.ts` and `tests/unit/permissions-matrix.test.ts`).
2. Logic in `src/lib/<topic>.server.ts`, guarded by `requirePermission` / `requireOrgPermission` (`src/lib/authz.server.ts:29,61`). Add `requireTwoStepSession` for money or role changes.
3. A thin wrapper in `src/lib/<topic>.functions.ts` with `.middleware([requireSupabaseAuth])` and `.validator(...)`. Lazy-import the `.server` file.
4. Query keys in `src/lib/queryKeys.ts:19`, a hook in `src/features/<domain>/`, and a page in `src/routes/_authenticated/`.
5. A unit test in `tests/unit/<topic>.test.ts`, plus a `tests/integration/real-db-<topic>.test.ts` for any database rule.
6. Make the code work **before** its migration is applied (the "not ready" pattern), because `main` deploys before anyone runs the migration.
