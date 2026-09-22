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
│   └── playwright-fixtures.ts          # Playwright test extensions with session injection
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

| Tier                              | Command                    | Target Duration  | Description                                                                                                   |
| --------------------------------- | -------------------------- | ---------------- | ------------------------------------------------------------------------------------------------------------- |
| **Unit Tests (`unit`)**           | `bun run test:unit`        | `< 1 second`     | Pure business logic, payroll formulas, date math, validation schemas, and property invariants                 |
| **Simulated Tests (`simulated`)** | `bun run test:integration` | `< 2 seconds`    | In-memory simulated Supabase/PostgREST engine testing table queries, column masking, and security functions   |
| **Real-DB Tests (`real-db`)**     | `bun run test:integration` | `< 5 seconds`    | Live Postgres/Supabase instance (when `TEST_DATABASE_URL` is set) verifying migrations & real DB RLS policies |
| **Performance Tests (`perf`)**    | `bun run test:perf`        | `< 2 seconds`    | Payroll calculation benchmarks, PDF throughput, large report grids, and concurrent sessions                   |
| **Coverage Report (`coverage`)**  | `bun run test:coverage`    | `< 4 seconds`    | Reports coverage across `src/lib/*.ts` and enforces **>=80% line coverage** for core money/approval modules   |
| **End-to-End Tests (`e2e`)**      | `bun run test:e2e`         | `~30-60 seconds` | Playwright real-browser flows covering complete employee and admin lifecycles                                 |
| **Accessibility Tests (`a11y`)**  | `bun run test:a11y`        | `~15-30 seconds` | Automated axe-core WCAG 2.1 AA checks and keyboard-only navigation flows                                      |
| **Full Suite**                    | `bun run test:all`         | `~1-2 minutes`   | Executes all test tiers from unit to browser E2E                                                              |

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

## Continuous Integration (CI)

The GitHub Actions workflow in `.github/workflows/ci.yml` enforces:

1. **On Every Commit**: Fast unit test tier completes in **< 30 seconds**.
2. **Business-Logic Coverage Gate**: Fails if `payroll.ts`, `leave-balance.server.ts`, or `chain-flow.server.ts` drops below **90% coverage** (currently at **100% / 100% / 98%**).
3. **On Pull Requests**: Integration, performance, E2E, and accessibility tests execute against a freshly seeded environment.
4. **Flaky Test Quarantine**: Any test annotated with `@flaky` or `@quarantine` is isolated in a separate non-blocking project to prevent pipeline stalls.
