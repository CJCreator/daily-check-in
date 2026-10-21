# Daily Check-In Test Suite

Comprehensive testing architecture implementing Task Group 8 (Unit, Integration, Property-Based, Performance, E2E, and Accessibility) based on the audited `requirements.md` and `design.md`.

The suite adheres to the defined testing pyramid: **~75% Unit**, **~20% Integration**, and **~5% E2E**.

---

## Directory Structure & Tier Organization

```
tests/
├── fixtures/                           # Shared Test Environment & Data Fixtures
│   ├── test-db.ts                      # Isolated DB engine & Supabase RLS simulation
│   ├── seed.ts                         # Baseline data fixture covering all role & config variants
│   ├── teardown.ts                     # Database reset & state cleanup
│   ├── time-control.ts                 # Time simulation (Asia/Kolkata) & direct cron job triggers
│   ├── auth-fixtures.ts                # Pre-authenticated role sessions (tokens & contexts)
│   ├── playwright-fixtures.ts          # Playwright test extensions: session injection + error guard
│   ├── global-warmup.ts                # Visits every route once so the first test is not a cold compile
│   ├── isolate-env.ts                  # bun test preload: blocks live Supabase credentials
│   ├── real-db.ts                      # Real-Postgres connection + per-test transaction rollback
│   └── storage-schema-shim.sql         # Minimal storage schema for a bare Postgres image
│
├── unit/                               # Fastest Tier (<30s total) — Pure Business Logic
│   ├── payroll.test.ts                 # Payroll formulas, PF/ESI/PT, LOP, Property 1 (fast-check)
│   ├── leave-balance.test.ts           # Accrual, consumption, rollover, Property 2 (fast-check)
│   ├── approval-chain.test.ts          # Stage-skips, escalation, visibility, Property 3 (fast-check)
│   ├── fnf.test.ts                     # Gratuity, notice recovery, encashment, Property 4 (fast-check)
│   ├── customization.test.mjs          # Sparse inheritance & week-off patterns
│   ├── nav.test.mjs                    # Navigation permissions & role reachability
│   └── security.test.mjs               # Password complexity, session timeouts, PII logging
│
├── integration/                        # ~20% Tier — Database, RLS, Column Security & Server Functions
│   ├── rls-enforcement.test.ts         # Negative permission tests, RLS functions & PII column masking
│   ├── server-functions.test.ts        # Bulk onboarding, payroll blockers, immutability, notifications
│   └── external-integrations.test.ts   # Email retry handling, Zoho Cliq webhook graceful degradation
│
├── perf/                               # Performance Suite (NFR-1 & NFR-2)
│   └── performance.test.ts             # Load time <2s, 100-emp payroll <30s, PDF <5s, 100 users
│
├── a11y/                               # Accessibility Suite (NFR-7)
│   └── accessibility.spec.ts           # Automated axe-core WCAG 2.1 AA scans & keyboard navigation
│
└── e2e/                                # ~5% Tier — Complete Browser User Journeys (Playwright)
    ├── 01-new-employee-onboarding.spec.ts     # Onboarded → first login → set password → mark attendance
    ├── 02-bulk-onboarding.spec.ts             # Download template → upload valid+invalid → commit valid
    ├── 03-standard-leave-approval.spec.ts     # Apply → queue → approve → finalizing status update
    ├── 04-stage-skip-hr-escalation.spec.ts    # Unassigned approver → skip → HR escalation in audit
    ├── 05-skip-level-override.spec.ts         # Skip-level override out-of-band with distinct UI badge
    ├── 06-full-payroll-cycle.spec.ts          # Create run → resolve blockers → calc → publish → PDF
    ├── 07-team-lead-attendance-edit.spec.ts   # Team lead inline attendance edit for direct reports
    ├── 08-direct-url-role-guards.spec.ts      # Direct URL access to unauthorized routes redirected
    └── 09-full-offboarding-lifecycle.spec.ts  # Resignation → clearance → F&F draft → alumni vault
```

---

## Running Tests Locally

### Run All Unit, Integration, and Performance Tests

```bash
bun test
# or
npm test
```

### Run Specific Test Tiers

| Tier                              | Command                    | Target Duration  | Description                                                                                                                          |
| --------------------------------- | -------------------------- | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| **Unit Tests (`unit`)**           | `bun run test:unit`        | `~7 seconds`     | Pure business logic, payroll formulas, date math, validation schemas, and property invariants                                        |
| **Simulated Tests (`simulated`)** | `bun run test:integration` | `< 2 seconds`    | In-memory simulated Supabase/PostgREST engine testing table queries, column masking, and security functions                          |
| **Real-DB Tests (`real-db`)**     | `bun run test:integration` | `< 5 seconds`    | Live Postgres (when `TEST_DATABASE_URL` is set): migrations replay, column grants, RLS. See below.                                   |
| **Performance Tests (`perf`)**    | `bun run test:perf`        | `< 2 seconds`    | Payroll calculation benchmarks, PDF throughput, large report grids, and concurrent sessions                                          |
| **Coverage Report (`coverage`)**  | `bun run test:coverage`    | `~15 seconds`    | Enforces **>=90% line coverage** on `payroll.ts`, `leave-balance.server.ts`, `chain-flow.server.ts` (80% on `fnf.ts`, `approval.ts`) |
| **End-to-End Tests (`e2e`)**      | `bun run test:e2e`         | `~3 minutes`     | Playwright real-browser flows covering complete employee and admin lifecycles                                                        |
| **Accessibility Tests (`a11y`)**  | `bun run test:a11y`        | `~3-4 minutes`   | Automated axe-core WCAG 2.1 AA checks and keyboard-only navigation flows                                                             |
| **Full Suite**                    | `bun run test:all`         | `~7 minutes`     | Executes all test tiers from unit to browser E2E                                                                                     |

---

## How Fixtures Work

### 1. Isolated Test Database (`tests/fixtures/test-db.ts`)

- **Dual Mode**:
  - **Real Database Mode (`real-db`)**: Runs against a real PostgreSQL / Supabase instance when `TEST_DATABASE_URL` is provided, applying all `drizzle/migrations` and executing queries under the authentic PostgreSQL planner with genuine RLS and column privileges.
  - **Simulated Mode (`simulated`)**: Uses `InMemoryTestDatabase`, an in-memory SQL and RLS simulation engine that implements:
    - Row Level Security (`can_view_employee`, `can_edit_attendance`, `can_override`, `has_role`)
    - Same-day attendance lockout in `Asia/Kolkata`
    - Column-level grant masking (`base_salary`, `pan`, `uan`, `esi_number` stripped for non-privileged actors)
    - Database immutability (blocking updates on published payroll runs or published payslips)
    - Object storage simulation (`payslips` bucket)

### 2. Known Baseline Seed Script (`tests/fixtures/seed.ts`)

Executes `seedDatabase(db)` before test runs to establish a known state containing:

- **Teams**: Team with lead (`Team Alpha`), team without lead (`Team Beta`), team covered by manager (`Team Gamma`), team with no manager (`Team Delta`).
- **Employees & Roles**: Regular Employee, Team Lead, Manager, Skip-Level Manager, HR Admin, and Dual Role user (Manager who is also Team Lead of their own team).
- **Attendance Codes**: Requiring approval (`CL`), no approval (`P`), archived (`ARCH_OLD`), plus standard working codes (`WFH`, `WO`, `PH`, `LA`).
- **Approval Chains**: Org-default chain, team-level override chain, chain ending in team_lead, chain ending in manager, chain ending in hr_admin, and orphaned chain with no active approvers (for escalation tests).
- **Salary Rules**: Org default + team override with employees varying in PF eligibility, PF capping, and ESI eligibility.
- **Holidays**: Mandatory public holiday (`Republic Day`) and optional floating holiday.
- **Offboarding**: Employees across every state (`active`, `notice_period`, `clearance_pending`, `settlement_drafted`, `settled_and_archived`).

### 3. Teardown Script (`tests/fixtures/teardown.ts`)

- Calls `teardownDatabase(db)` to clear all tables and reset the storage buckets in foreign-key dependency order.

### 4. Time Control & Fast-Forwarding (`tests/fixtures/time-control.ts`)

- **Simulated Date/Time**: `setSimulatedTime("2026-09-17")` controls the system date in `Asia/Kolkata` timezone without waiting for real calendar days.
- **Advance Time**: `advanceTime({ days: 3 })` simulates approval timeouts.
- **Direct Job Invocations**:
  - `triggerApprovalTimeoutSweep(db, simulatedNow)`: Directly executes the approval timeout sweep rather than waiting for the 01:15 UTC cron schedule.
  - `triggerLeaveAccrualAndRollover(db, fromYear, toYear)`: Directly executes the annual leave rollover with carry-forward capping.
- **Reset**: `restoreRealTime()` restores system wall clock time.

### 5. Pre-Authenticated Sessions (`tests/fixtures/auth-fixtures.ts`)

Exports `AUTH_FIXTURES` with pre-computed valid JWT tokens and user contexts for each role:

- `AUTH_FIXTURES.employee`
- `AUTH_FIXTURES.teamLead`
- `AUTH_FIXTURES.manager`
- `AUTH_FIXTURES.skipLevelManager`
- `AUTH_FIXTURES.hrAdmin`
- `AUTH_FIXTURES.dualRole`

Use `authenticateAs(page, 'hrAdmin')` in Playwright or `db.createClient(AUTH_FIXTURES.hrAdmin)` in integration tests to run authenticated queries without repeating the login UI.

---

## Real-Postgres tests

Every `tests/integration/real-db-*.test.ts` file plus `apply-migrations.test.ts` and
`payroll-overlap-db.test.ts` skips itself unless a database is configured. To run them:

```bash
# 1. A throwaway Supabase-flavoured Postgres (do NOT reuse your local Supabase dev database).
docker run -d --name kiro-test-pg -e POSTGRES_PASSWORD=postgres -p 54329:5432 supabase/postgres:17.6.1.178

# 2. Replay every migration from scratch onto the empty database, then run the access tests.
export TEST_DATABASE_URL="postgresql://supabase_admin:postgres@127.0.0.1:54329/postgres"
bun test tests/integration/apply-migrations.test.ts
bun test tests/integration/real-db-*.test.ts tests/integration/payroll-overlap-db.test.ts
```

- The migration replay **mutates** the database and cannot be repeated on the same one — recreate the
  container between runs. The access tests do not: each assertion seeds its own fixtures inside a
  transaction and rolls it back.
- The connection must be able to `SET ROLE authenticated | anon | service_role` and insert into
  `auth.users`, hence `supabase_admin` rather than `postgres` on this image.
- `tests/fixtures/storage-schema-shim.sql` supplies the two `storage` tables a bare image lacks. It is
  `IF NOT EXISTS` throughout, so it is a no-op against a full Supabase stack.
- Fixtures set `request.jwt.claim.sub` as well as `request.jwt.claims`; on some images `auth.uid()` reads
  only the former, and a NULL uid would make every row-level check pass vacuously.

---

## Continuous Integration (CI)

`.github/workflows/ci.yml` defines three jobs. It had been removed twice (commits `7d0c7e0`, `7628560`)
because the push token lacked the `workflow` scope; it is restored and the token in use now has that
scope.

1. **`unit`** — lint, typecheck, `bun run test:coverage` (unit + in-memory integration, then the coverage
   gate above) and `bun run test:perf`. Tests that build calendar dates also run under an explicit
   non-UTC timezone (`tests/unit/f40-optional-holiday.test.ts`) because GitHub's runners are not UTC.
2. **`real-postgres`** — starts `supabase/postgres:17.6.1.178` with `docker run`, trying
   `mirror.gcr.io` first because anonymous pulls from `public.ecr.aws` are rate-limited
   (`toomanyrequests: Data limit exceeded`). Then replays all migrations and runs the real-database
   access tests plus `scripts/verify-production.sql`.
3. **`browser`** — production build, Playwright E2E (21 journeys) and axe-core scans (33 checks), blocking.
   Every Supabase call is answered by `tests/fixtures/playwright-fixtures.ts`, not a real backend. The
   job inherits the committed `.env` (public URL, publishable key and project id only) and must not
   override those variables: Vite gives the file precedence, so an override makes the app look up its
   session under one storage key while the fixture seeds another, and every screen redirects to
   `/auth`. The global warmup is capped at eight minutes and logs each route, so a broken auth fixture
   fails the job instead of holding it until the 30-minute timeout.

### Browser tests fail on page errors

The `test` exported by `tests/fixtures/playwright-fixtures.ts` includes an automatic fixture that fails a
test if its page throws an uncaught exception or logs `console.error`. This caught a TanStack Router
dev warning (`Can't perform a React state update on a component that hasn't mounted yet`) that no
assertion was checking. The fix was installing `node_modules` from the committed `bun.lock`: the lock
pins `@tanstack/react-router` 1.170.41, whose reworked `Transitioner` no longer sets state on a fiber
that has not mounted, while the local `node_modules` was still on 1.170.18.

Keep `IGNORED_BROWSER_ERRORS` empty unless an upstream bug genuinely cannot be fixed here, and record
the upstream issue in a comment so the entry can be deleted when it lands.

Any test annotated `@flaky` or `@quarantine` runs in a separate project (`quarantine` in
`playwright.config.ts`) instead of the blocking suite.
