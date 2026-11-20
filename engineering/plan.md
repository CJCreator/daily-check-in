# Implementation plan

> Maintained by AI-EOS (`/ai-eos:plan`). The machine-readable plan is `engineering/.ai-eos/tasks.json`.
> After approval this file and tasks.json are **frozen**: any change invalidates the approval and
> returns the workflow to `AWAITING_APPROVAL`.
> Approve by typing `/ai-eos:plan approve` yourself. The model cannot approve on your behalf.

## Approval

<!-- ai-eos:begin approval -->
- Status: **APPROVED**
- Record: APR-002 by Saravanakumar at 2026-11-01T08:13:27.396Z (UserPromptExpansion)
- Approved artifact SHA-256: `0034f9dfd26dfcb4924a410689e0adbee09f91bf0bbebd7ae21883cff651fad6`
<!-- ai-eos:end approval -->

## Scope

**In scope:** REQ-001 to REQ-029, all active.

- **Seeded E2E verification of every role's flows** on the local Docker Supabase stack: REQ-001 to REQ-028.
- **Fixes for the 2 blocker and 17 major issues** in `engineering/issue-inventory.md`: REQ-029, per developer decision Q-02.

Developer decisions applied (2026-10-30):

| Decision | Applied as |
|---|---|
| Q-01 | Fixture personas: one admin-only user, one second HR user |
| Q-02 | Fix blockers and majors; file minors and cosmetics |
| Q-12 | Full rebuild and seed before each run |
| Q-16 | Admin role follows spec §4.3 |
| Secret scan | Advisory, not mandatory |

**Out of scope:**

- Fixing the 44 minor and cosmetic issues. QA-009 files them under `.scratch/e2e-verification/issues/` and the seeded suites track them by issue ID.
- Regenerating `src/integrations/supabase/types.ts` (RISK-009, minor).
- Stopping git from tracking `.env`, and the other secret-scan findings. These are logged as an issue and a risk.
- Any change to the GitHub CI workflow, which runs lint, typecheck and build only (REQ-028 AC-2).
- The hosted Supabase project. Nothing in this plan connects to it.
- Commits. Nothing is committed until the developer asks.

## Approach

**1. Environment first (QA-001, BE-001).**

- Every seeded run is pinned to the local stack by a fail-closed environment layer, `scripts/e2e/local-env.ts`. It reads `supabase status -o env`, refuses non-local URLs, runs bun with `--no-env-file`, blanks the outbound webhooks and never prints keys.
- A rebuild script resets the stack and replays every migration with a ledger. `e2e:migrate` applies new migrations without a full reset, so migration tasks can test their own files.
- The seed is fixed so a clean stack seeds twice in a row and every persona can sign in. The analysis stage reproduced each failure: `user_roles` conflict, published payroll run, unmatched GoTrue message, upserts with no conflict target, SQL mode creating no logins. The seed also refuses remote targets and gains `--with-test-personas`.
- See `engineering/architecture.md` (seed modes, env precedence) and `engineering/repo-analysis.md` (ISS-01 to ISS-09).

**2. Fixes in parallel (wave 1–3).**

- **Backend.** Three migrations with fixed, gapless numbers, then the notification fix:

  | Task | Migration | Fixes |
  |---|---|---|
  | BE-002 | 0099 | browser column grants (UIS-01, UIS-02) |
  | BE-004 | 0100 | admin role per §4.3 (ISS-11, ISS-12) |
  | BE-006 | 0101 | no sign-up, no first-user HR bootstrap (ISS-17) |

  BE-005 fixes the stuck-HR-stage notifications (ISS-15).

- **Frontend.**
  - FE-001: personal leave balances and visible company-profile errors (UIS-03).
  - FE-003: safe bulk marking (UIS-05).
  - FE-004: People & Teams table (UIS-11).
  - FE-002: one navigation registry for header, hubs, palette and guard. It covers admin reach (ISS-10), alumni (UIS-04) and central content width (U-8).
- **Seed data.** BE-007 adds the Phase 6 seed data the flows need (ISS-07).
- **Tests.** Every fix carries a unit or integration regression test that fails before the change.

**3. Seeded harness (QA-002).**

- A separate Playwright project, `playwright.seeded.config.ts`, with its own server on port 8090. Persona sign-in is real, through `/auth`, with cached storage state.
- Every test fails on any `*.supabase.co` request, on a 4xx/5xx from the local API, or on a console error, unless that is allow-listed by issue ID.
- A known-defect helper wraps `test.fail()` with an issue ID.
- `bun run test:seeded` runs guard, rebuild, seed, preflight, Playwright and the report.
- The mock suites in `tests/e2e` stay a separate fast project (Q-06).

**4. Role suites, one at a time (QA-003 to QA-008).**

- All suites share one local stack, and every run rebuilds it. So they are chained with `depends_on` and only one runs at a time.
- Order: auth and permissions, employee and team lead, manager and approval chain, HR and payroll, admin and lifecycle, then UI quality.
- Assertions are never weakened. Known open defects are tracked by issue ID, and new defects are reported to the orchestrator.

**5. Close-out (DOC-001, QA-009).**

- DOC-001 completes the flow inventory in `requirements.md`.
- QA-009 files every open issue as a `.scratch` issue, writes the flow → test → issue coverage matrix with a unit test that keeps it honest, and marks the blockers and majors fixed in the inventory. It then runs the full seeded suite.

## Tasks

<!-- ai-eos:begin tasks -->
| ID | Title | Agent | Requirements | Depends on | Priority | Complexity | Status |
|---|---|---|---|---|---|---|---|
| QA-001 | Local-only E2E environment tooling (guard, rebuild, migrate, seed, preflight) | qa-engineer | REQ-003, REQ-004, REQ-005 | — | critical | M | VERIFIED |
| BE-001 | Make the seed idempotent, clean-stack safe, locally guarded, with test personas | backend-engineer | REQ-004, REQ-005, REQ-029 | — | critical | L | VERIFIED |
| DOC-001 | Complete the per-role flow inventory | requirement-analyst | REQ-001 | — | high | M | VERIFIED |
| BE-005 | Stuck HR approval stage escalates to admins and never the requester | backend-engineer | REQ-029, REQ-014 | — | high | S | VERIFIED |
| FE-001 | Personal leave balances and visible company-profile errors | frontend-engineer | REQ-029, REQ-009 | — | high | M | VERIFIED |
| FE-003 | Safe bulk marking in Team today | frontend-engineer | REQ-029, REQ-010, REQ-024 | — | high | S | VERIFIED |
| FE-004 | Redesign the People & Teams table rows | frontend-engineer | REQ-029, REQ-012 | — | high | M | VERIFIED |
| BE-002 | Grant browser reads on non-sensitive columns (migration 0099) | backend-engineer | REQ-029 | QA-001 | high | S | REPORTED |
| BE-004 | Admin role per spec §4.3 (migration 0100 and permission matrix) | backend-engineer | REQ-029, REQ-013, REQ-015, REQ-016 | QA-001 | high | M | REPORTED |
| BE-006 | Remove open sign-up and the first-user HR bootstrap (migration 0101) | backend-engineer | REQ-029, REQ-008 | QA-001 | high | S | REPORTED |
| BE-007 | Seed the empty Phase 6 data the flows need | backend-engineer | REQ-029, REQ-009, REQ-012 | BE-001 | medium | L | VERIFIED |
| FE-002 | Navigation, route guard and shell fixes (admin, alumni, content width) | frontend-engineer | REQ-029, REQ-013, REQ-016, REQ-017, REQ-020 | BE-004, FE-001 | high | L | PENDING |
| QA-002 | Seeded Playwright harness and one-command runner | qa-engineer | REQ-002, REQ-003, REQ-005, REQ-006, REQ-007, REQ-028, REQ-029 | QA-001, BE-001, BE-002, BE-004, BE-006 | critical | L | PENDING |
| QA-003 | Seeded suites: authentication/session and permission boundaries | qa-engineer | REQ-008, REQ-017 | QA-002, FE-002 | critical | L | PENDING |
| QA-004 | Seeded suites: employee and team lead flows | qa-engineer | REQ-009, REQ-010, REQ-024 | QA-003, FE-001, FE-003, BE-007 | high | L | PENDING |
| QA-005 | Seeded suites: manager flows and the cross-role approval chain | qa-engineer | REQ-011, REQ-014, REQ-006, REQ-024 | QA-004, BE-005 | high | L | PENDING |
| QA-006 | Seeded suites: HR flows and the payroll cycle with second-person publish | qa-engineer | REQ-012, REQ-015, REQ-024 | QA-005, FE-004, BE-007 | high | L | PENDING |
| QA-007 | Seeded suites: admin flows and offboarding, F&F and alumni | qa-engineer | REQ-013, REQ-016 | QA-006, FE-002 | high | L | PENDING |
| QA-008 | Seeded UI-quality suites and repeatable signed-in sweep | qa-engineer | REQ-018, REQ-019, REQ-020, REQ-021, REQ-022, REQ-023 | QA-007 | high | L | PENDING |
| QA-009 | Issue files, coverage matrix and full seeded run | qa-engineer | REQ-025, REQ-026, REQ-027, REQ-029 | QA-008, DOC-001 | high | L | PENDING |

### QA-001 — Local-only E2E environment tooling (guard, rebuild, migrate, seed, preflight)

Create scripts/e2e/ tooling that pins every run to the local Docker Supabase stack, fail-closed. (1) local-env: read `supabase status -o env`, export SUPABASE_URL, VITE_SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, VITE_SUPABASE_PUBLISHABLE_KEY, SUPABASE_SERVICE_ROLE_KEY and TEST_DATABASE_URL from it; unset DATABASE_URL and LOVABLE_DB_MIGRATION_URL; set ZOHO_CLIQ_WEBHOOK_URL and CRON_HEARTBEAT_URL to empty; refuse (exit non-zero, naming the variable) if any Supabase/database URL is not 127.0.0.1 or localhost; never print key values; never read or write .env (run bun with --no-env-file). (2) with-local-env.ts <cmd...>: run a command under that environment. (3) e2e:rebuild: `supabase db reset --local`, then apply drizzle/migrations/NNNN_*.sql in order with ON_ERROR_STOP and record each applied file in a ledger table (e.g. e2e_meta.applied_migrations). (4) e2e:migrate: apply every migration file not yet in the ledger, in order (set-based, so a gap filled later is still applied). (5) e2e:seed: run scripts/seed-company.ts in supabase_client mode under local-env, passing the test-persona flag once BE-001 provides it. (6) e2e:preflight: guard check, ledger equals the migration files on disk (names the first missing migration and its objects), and with --schema-only stops there; otherwise also runs seed:verify. Add package.json scripts e2e:rebuild, e2e:migrate, e2e:seed, e2e:preflight. Document usage in docs/runbooks/local-e2e.md. Reference implementation used during analysis: the orchestrator's scratch scripts behaved this way (reset + replay 0000-0098 succeeded).

- **Requirements:** REQ-003, REQ-004, REQ-005 · **Agent:** qa-engineer · **Priority:** critical · **Complexity:** M · **P2 (sensitive)**
- **Depends on:** none
- **File ownership:** `scripts/e2e/**`, `tests/unit/e2e-local-env.test.ts`, `package.json`, `docs/runbooks/local-e2e.md`
- **Acceptance criteria:**
  - REQ-003 AC-1: when any Supabase or database URL resolves to a non-local host (e.g. hphsehdynimpbrsciekl.supabase.co), every e2e script aborts before any write and names the offending variable
  - REQ-003 AC-2: with LOVABLE_DB_MIGRATION_URL non-local and DATABASE_URL local, e2e:seed aborts and seeds neither database
  - REQ-003 AC-3: no e2e script reads or modifies .env (bun runs use --no-env-file; unit test asserts it)
  - REQ-003 AC-4: with a local stack the guard passes and logs the local API and DB hosts, never key values
  - REQ-004 AC-1: when a migration file is missing from the ledger, e2e:preflight fails and names that migration and the objects it creates
  - REQ-005: e2e:rebuild resets the local stack and replays every migration 0000..latest in order, exiting non-zero on the first failure
  - e2e:migrate applies every migration file absent from the ledger, including one numbered below the current maximum
- **Validation commands:**
  - CHK-QA-001-UNIT (unit): `bun test tests/unit/e2e-local-env.test.ts`
  - CHK-QA-001-REBUILD (integration): `bun run e2e:rebuild && bun run e2e:preflight --schema-only`
- **Expected outputs:**
  - scripts/e2e/local-env.ts
  - scripts/e2e/with-local-env.ts
  - scripts/e2e/rebuild-db.ts
  - scripts/e2e/migrate.ts
  - scripts/e2e/seed.ts
  - scripts/e2e/preflight.ts
  - package.json e2e:* scripts
  - unit tests
  - docs/runbooks/local-e2e.md
- **Execution status:** VERIFIED

### BE-001 — Make the seed idempotent, clean-stack safe, locally guarded, with test personas

Fix scripts/seed-company.ts (inventory ISS-01..ISS-06, ISS-09). (a) user_roles upsert with onConflict 'user_id,role' (ISS-01). (b) Every upsert gets an explicit onConflict matching its table's unique key; GoTrue 'A user with this email address has already been registered' is treated as already-exists (ISS-03). (c) Payroll: insert runs as draft, insert payslips including NOT NULL deductions and their components, then move the run to its seeded status through allowed transitions (ISS-02). (d) postgres_direct/SQL modes: refuse with a clear message when the seeded auth.users rows do not exist, instead of reporting success with no logins (ISS-04). (e) Print the target host and refuse a non-local target unless --allow-remote is passed (ISS-09). (f) --with-test-personas adds an admin-only user and a second HR user in the kirotech.in domain, idempotently; --rollback removes them (ISS-05, Q-01). (g) alumni_portal_days = 90 (ISS-06, D6). (h) seed:verify adds a sign-in probe for every seeded persona and checks role counts employee=20, team_lead=4, manager=1, hr_admin=1 plus the test personas when present (REQ-004 AC-2). Keep fixed IDs and existing persona data; update docs/SEEDED-ONBOARDING-GUIDE.md for the new flags and the 90-day window. Never print the demo password.

- **Requirements:** REQ-004, REQ-005, REQ-029 · **Agent:** backend-engineer · **Priority:** critical · **Complexity:** L · **P2 (sensitive)**
- **Depends on:** none
- **File ownership:** `scripts/seed-company.ts`, `tests/unit/seed-company.test.ts`, `docs/SEEDED-ONBOARDING-GUIDE.md`
- **Acceptance criteria:**
  - REQ-029 AC-2 (unit part): generated upsert calls carry onConflict targets for user_roles (user_id,role), manager_teams and every other table with a unique key
  - Payroll seed data inserts runs as draft before payslips; every payslip row includes deductions
  - The already-registered GoTrue message is treated as success
  - A non-local target is refused unless --allow-remote is passed; the target host is printed
  - --with-test-personas yields one admin-only and one second HR persona; --rollback removes them
  - alumni_portal_days is 90
  - seed:verify signs in as every persona and checks role counts (REQ-004 AC-2); the password never appears in output
  - End-to-end proof (seed twice on a clean stack, all personas sign in) is executed by QA-002
- **Validation commands:**
  - CHK-BE-001-UNIT (unit): `bun test tests/unit/seed-company.test.ts`
- **Expected outputs:**
  - fixed scripts/seed-company.ts
  - unit tests
  - updated onboarding guide
- **Execution status:** VERIFIED

### DOC-001 — Complete the per-role flow inventory

In engineering/requirements.md, section 'Documented flows per role': give each of the 70 flows (F-AUTH-01..F-SYS-01) all eight fields, map every route file under src/routes/_authenticated/ to at least one flow or mark it 'no documented flow' with a reason, and make flows with conflicting sources (C-1..C-10) cite both sources. Use engineering/repo-analysis.md (flow-to-route mapping) and architecture.md. Correct the flow count statements (70, not 74). Do not change requirement statuses or acceptance criteria.

- **Requirements:** REQ-001 · **Agent:** requirement-analyst · **Priority:** high · **Complexity:** M
- **Depends on:** none
- **File ownership:** `engineering/requirements.md`
- **Acceptance criteria:**
  - REQ-001 AC-1: every flow ID F-AUTH-01..F-SYS-01 is present with all eight fields filled
  - REQ-001 AC-2: every route file under src/routes/_authenticated/ is referenced by a flow or listed as 'no documented flow' with a reason
  - REQ-001 AC-3: each flow with conflicting sources cites both sources and its C-n conflict
- **Validation commands:**
  - waived: Documentation completeness is reviewed manually by the orchestrator against the route list; QA-009's coverage-matrix unit test then mechanically checks that every flow ID in requirements.md appears in engineering/coverage-matrix.md.
- **Expected outputs:**
  - completed flow inventory in engineering/requirements.md
- **Execution status:** VERIFIED

### BE-005 — Stuck HR approval stage escalates to admins and never the requester

Inventory ISS-15. When an HR approval stage times out or has no eligible approver, notify every hr_admin and admin user except the requester; if the requester is the only HR user, the admin users receive it. Approver resolution for an HR stage must exclude the requester (spec §5.1, REQ-014 AC-5). Change src/lib/chain-flow.server.ts and, if needed, the recipient helper in src/lib/notify.server.ts. Add a regression unit test that fails on the current code.

- **Requirements:** REQ-029, REQ-014 · **Agent:** backend-engineer · **Priority:** high · **Complexity:** S
- **Depends on:** none
- **File ownership:** `src/lib/chain-flow.server.ts`, `src/lib/notify.server.ts`, `tests/unit/chain-flow-hr-escalation.test.ts`
- **Acceptance criteria:**
  - A stuck HR stage notifies all hr_admin and admin users except the requester
  - When the requester is the only HR user, admin users are notified and the requester is not
  - HR-stage approver resolution never returns the requester
  - The regression test fails against the pre-fix code and passes after
- **Validation commands:**
  - CHK-BE-005-UNIT (unit): `bun test tests/unit/chain-flow-hr-escalation.test.ts tests/unit/approval-notifications.test.ts`
- **Expected outputs:**
  - chain-flow fix
  - regression unit test
- **Execution status:** VERIFIED

### FE-001 — Personal leave balances and visible company-profile errors

Inventory UIS-03 and UIS-01 (client part). Add a personal leave-balance query in src/lib/data.ts filtered to the signed-in user's employee_id and use it wherever the UI says 'Your leave balance' or validates the user's own balance (LeaveBalanceSummary, LeaveRequestSheet, requests.tsx, CockpitHome). HR's Policies > Leave balances panel keeps the all-employees query. companyProfileQuery must surface errors (throw) instead of returning null on a failed read, so screens show an error state rather than silently blank branding. Remove the duplicate React key warning. Extract the selection/scoping logic into a pure function and unit-test it.

- **Requirements:** REQ-029, REQ-009 · **Agent:** frontend-engineer · **Priority:** high · **Complexity:** M
- **Depends on:** none
- **File ownership:** `src/lib/data.ts`, `src/components/leave/LeaveRequestSheet.tsx`, `src/routes/_authenticated/requests.tsx`, `src/components/home/CockpitHome.tsx`, `src/components/LeaveBalanceSummary.tsx`, `tests/unit/personal-leave-balances.test.ts`, `tests/unit/leave-balance-summary.test.ts`
- **Acceptance criteria:**
  - For an HR user, 'Your leave balance' lists only that user's own balances (one row per leave type), on Home and Requests
  - Leave application balance checks use only the applicant's own balances
  - Policies > Leave balances still lists every employee for HR
  - A failed company_profile read raises an error the screen can show; no silent null
  - No duplicate-key React warning on Home or Requests
  - Unit tests cover the scoping function and fail on the pre-fix behaviour
- **Validation commands:**
  - CHK-FE-001-UNIT (unit): `bun test tests/unit/personal-leave-balances.test.ts tests/unit/leave-balance-summary.test.ts`
- **Expected outputs:**
  - personal balance query and call-site changes
  - unit tests
- **Execution status:** VERIFIED

### FE-003 — Safe bulk marking in Team today

Inventory UIS-05. In src/components/home/TeamBlock.tsx no team member is preselected for bulk marking. Bulk mark opens a confirmation that lists each selected person and the chosen code before anything is written (REQ-010 AC-5), and the whole job takes at most 3 actions (REQ-024 AC-6). Move the selection and confirmation-summary logic into a pure module and unit-test it.

- **Requirements:** REQ-029, REQ-010, REQ-024 · **Agent:** frontend-engineer · **Priority:** high · **Complexity:** S
- **Depends on:** none
- **File ownership:** `src/components/home/TeamBlock.tsx`, `src/components/home/team-bulk-mark.ts`, `tests/unit/team-bulk-mark.test.ts`, `tests/unit/home-team.test.ts`
- **Acceptance criteria:**
  - On load, no member is selected for bulk marking
  - Bulk mark shows a confirmation listing each selected person and the code; nothing is written before confirming
  - Select, choose code and confirm takes at most 3 actions
  - Unit tests cover default selection and the confirmation summary
- **Validation commands:**
  - CHK-FE-003-UNIT (unit): `bun test tests/unit/team-bulk-mark.test.ts tests/unit/home-team.test.ts`
- **Expected outputs:**
  - TeamBlock changes
  - pure bulk-mark module
  - unit tests
- **Execution status:** VERIFIED

### FE-004 — Redesign the People & Teams table rows

Inventory UIS-11. In the People & Teams directory: remove inline role checkboxes and inline team selects from table rows; role and team changes move into the existing Edit dialog with an explicit save (role changes still go through the guarded role-assignment path). Rows fit one line at 1440 px; 'Joined' dates and the 'Employee ID' header do not wrap; the team lead's base Employee role displays consistently; a disabled 'Notify' explains why (visible helper or tooltip); the header team count matches the teams shown (count 'No team' separately). Keep the destructive Offboard action out of the default row (overflow menu or Edit dialog). Admin role is not assignable here (Roles & access owns it). Extract count/format logic into a pure function with unit tests.

- **Requirements:** REQ-029, REQ-012 · **Agent:** frontend-engineer · **Priority:** high · **Complexity:** M
- **Depends on:** none
- **File ownership:** `src/features/employees/**`, `src/routes/_authenticated/employees.tsx`, `tests/unit/employees-table.test.ts`
- **Acceptance criteria:**
  - No inline role checkboxes or team selects in table rows; edits happen in the Edit dialog with explicit save
  - Rows fit a single line at 1440 px; dates and headers do not wrap
  - Team count in the header equals the distinct teams listed (plus a separate 'No team' count)
  - Disabled Notify shows why it is disabled
  - Offboard is not a one-click link in every row
  - Unit tests cover the extracted count/format logic
- **Validation commands:**
  - CHK-FE-004-UNIT (unit): `bun test tests/unit/employees-table.test.ts`
- **Expected outputs:**
  - redesigned employees table and edit flow
  - unit tests
- **Execution status:** VERIFIED

### BE-002 — Grant browser reads on non-sensitive columns (migration 0099)

Inventory UIS-01, UIS-02, UIS-21. Migration drizzle/migrations/0099_browser_column_grants.sql: GRANT SELECT to authenticated on company_profile(logo_pdf_url, optional_holiday_quota) and employees(classification, deleted_at, is_archived, alumni_access_until). Do not grant salary, bank, tax-identifier, PAN/UAN/ESI, DOB, gender, address or emergency-contact columns. Add tests/integration/real-db-browser-column-grants.test.ts that (1) asserts these grants and the continued absence of grants on the sensitive columns, and (2) for each browser-side select of company_profile and employees in src (non-.server files plus user-JWT server functions such as hr-reports.functions.ts), asserts every selected column is readable by authenticated. If hr-reports.functions.ts needs a select change, make it.

- **Requirements:** REQ-029 · **Agent:** backend-engineer · **Priority:** high · **Complexity:** S · **P2 (sensitive)**
- **Depends on:** QA-001
- **File ownership:** `drizzle/migrations/0099_browser_column_grants.sql`, `tests/integration/real-db-browser-column-grants.test.ts`, `src/lib/hr-reports.functions.ts`
- **Acceptance criteria:**
  - REQ-029 AC-3 (data part): authenticated can read the six listed columns; sensitive employee columns stay unreadable
  - Every company_profile/employees column selected by browser code or user-JWT server functions is readable by authenticated
  - HR Reports loads for the seeded HR persona (no 'permission denied for table employees')
  - The integration test fails before 0099 is applied and passes after
- **Validation commands:**
  - CHK-BE-002-INT (integration): `bun run e2e:migrate && bun run e2e:with-local-env bun --no-env-file test tests/integration/real-db-browser-column-grants.test.ts`
- **Expected outputs:**
  - migration 0099
  - integration test
- **Execution status:** REPORTED

### BE-004 — Admin role per spec §4.3 (migration 0100 and permission matrix)

Inventory ISS-11, ISS-12; developer decision Q-16. Migration drizzle/migrations/0100_admin_permissions_spec.sql grants admin the self-service set (attendance.mark, leave.apply, regularization.request, reimbursement.claim, payslip.view, documents.view) and fnf.settle (confirm only; payroll.publish is already granted by 0082). Mirror the change in src/lib/permissions.ts so the static matrix matches the DB, update tests/unit/permissions-matrix.test.ts, and add tests/integration/real-db-admin-permissions.test.ts proving an admin-only user can confirm an F&F settlement prepared by another user and cannot confirm one they prepared.

- **Requirements:** REQ-029, REQ-013, REQ-015, REQ-016 · **Agent:** backend-engineer · **Priority:** high · **Complexity:** M · **P2 (sensitive)**
- **Depends on:** QA-001
- **File ownership:** `drizzle/migrations/0100_admin_permissions_spec.sql`, `src/lib/permissions.ts`, `tests/unit/permissions-matrix.test.ts`, `tests/unit/permissions-admin.test.ts`, `tests/integration/real-db-admin-permissions.test.ts`
- **Acceptance criteria:**
  - admin holds exactly the spec §4.3 set: the six self-service permissions, announcements.send, payroll.publish, fnf.settle, roles.assign, settings.manage, system.health, audit.view
  - src/lib/permissions.ts matches the DB matrix (permissions-matrix test passes)
  - An admin-only user can confirm F&F prepared by another user; self-confirmation is refused
  - Integration test fails before 0100 and passes after
- **Validation commands:**
  - CHK-BE-004-UNIT (unit): `bun test tests/unit/permissions-matrix.test.ts tests/unit/permissions-admin.test.ts`
  - CHK-BE-004-INT (integration): `bun run e2e:migrate && bun run e2e:with-local-env bun --no-env-file test tests/integration/real-db-admin-permissions.test.ts`
- **Expected outputs:**
  - migration 0100
  - permissions.ts update
  - unit and integration tests
- **Execution status:** REPORTED

### BE-006 — Remove open sign-up and the first-user HR bootstrap (migration 0101)

Inventory ISS-17; REQ-008 AC-7. Migration drizzle/migrations/0101_remove_signup_bootstrap.sql replaces handle_new_user so the first auth user is no longer granted hr_admin (linking a new auth user to an existing employee record by email keeps working) and makes signup_open() return false. Remove the sign-up mode from src/routes/auth.tsx (no sign-up link, no 'Request a demo'). Update docs/runbooks/admin-recovery.md: the first admin of a fresh environment is created with scripts/grant-admin.ts. Add an integration test proving a first user on an empty user_roles gets no hr_admin, and a unit test that the auth route offers no sign-up. Update tests/integration/real-db-signup-closed.test.ts, whose case 3 pins the removed first-user bootstrap (re-plan 2026-10-31).

- **Requirements:** REQ-029, REQ-008 · **Agent:** backend-engineer · **Priority:** high · **Complexity:** S · **P2 (sensitive)**
- **Depends on:** QA-001
- **File ownership:** `drizzle/migrations/0101_remove_signup_bootstrap.sql`, `src/routes/auth.tsx`, `tests/integration/real-db-no-signup-bootstrap.test.ts`, `tests/integration/real-db-signup-closed.test.ts`, `tests/unit/auth-no-signup.test.ts`, `docs/runbooks/admin-recovery.md`
- **Acceptance criteria:**
  - A first auth user on an empty user_roles receives no hr_admin role
  - A new auth user whose email matches an employee record is still linked to it
  - /auth offers no sign-up and no 'Request a demo' link (REQ-008 AC-7)
  - admin-recovery runbook documents creating the first admin with scripts/grant-admin.ts
  - Integration test fails before 0101 and passes after
  - tests/integration/real-db-signup-closed.test.ts no longer asserts the first-user hr_admin bootstrap and passes after 0101
- **Validation commands:**
  - CHK-BE-006-UNIT (unit): `bun test tests/unit/auth-no-signup.test.ts`
  - CHK-BE-006-INT (integration): `bun run e2e:migrate && bun run e2e:with-local-env bun --no-env-file test tests/integration/real-db-no-signup-bootstrap.test.ts tests/integration/real-db-signup-closed.test.ts`
- **Expected outputs:**
  - migration 0101
  - auth route change
  - tests
  - runbook update
- **Execution status:** REPORTED

### BE-007 — Seed the empty Phase 6 data the flows need

Inventory ISS-07. Extend scripts/seed-company.ts (idempotent, fixed IDs, dates relative to the seed day where the flow depends on 'today') with: employee documents and a document type per category; assets with one active assignment (and one assigned to Tanya Kapoor, who is in clearance); one issued HR letter; reimbursement categories with one submitted and one approved claim; tax declarations for at least two employees; onboarding checklist tasks and a probation end date for Meenakshi Sundaram; work sessions (check-in/out with a break) for the last 5 working days for the Frontend Platform team; a few notifications; salary history rows; teams.department for all four teams; a second location with its holiday calendar. Update seed:verify counts and docs/SEEDED-ONBOARDING-GUIDE.md.

- **Requirements:** REQ-029, REQ-009, REQ-012 · **Agent:** backend-engineer · **Priority:** medium · **Complexity:** L
- **Depends on:** BE-001
- **File ownership:** `scripts/seed-company.ts`, `tests/unit/seed-phase6-data.test.ts`, `docs/SEEDED-ONBOARDING-GUIDE.md`
- **Acceptance criteria:**
  - Each listed dataset is seeded idempotently with fixed IDs
  - Data that flows read as 'today' or 'recent' is relative to the seed day
  - seed:verify checks the new counts
  - Unit tests validate the generated rows against the 0090-0096 schema requirements (NOT NULL, enums, foreign keys by ID)
- **Validation commands:**
  - CHK-BE-007-UNIT (unit): `bun test tests/unit/seed-phase6-data.test.ts`
- **Expected outputs:**
  - extended seed
  - unit tests
  - guide update
- **Execution status:** VERIFIED

### FE-002 — Navigation, route guard and shell fixes (admin, alumni, content width)

Inventory ISS-10 (A-2/C-10), UIS-04 (A-1, A-5), U-8/UIS-20; decision Q-16. (1) Admin nav per spec.md:275 and §4.3: employee self-service items plus Roles & access, Audit log, Settings, System health, Data retention, Go-live; admin gets the matching Manage hub. Settings, System Health and Data Retention pages gate on settings.manage / system.health permissions instead of isHrAdmin. (2) Alumni: the guard allow-list is derived from the alumni nav and includes /my-documents; header, drawer, mobile bottom bar and command palette show only Alumni Vault, My Payslips, My Documents, My Profile; no Check In control is rendered for a settled alumni user. (3) Header, Manage hubs, command palette and guard derive reachability from one registry so they agree per role (REQ-017 AC-6). (4) Content width: table-heavy screens (requests, codes, data retention, holidays, documents, payslips, policies, audit log, reports) render at full shell width at desktop sizes; form-only screens keep the narrow column; decide this centrally (registry or AppShell), not per route file. Add unit tests for the registry (per-role destinations, alumni allow-list, admin reachability, layout policy).

- **Requirements:** REQ-029, REQ-013, REQ-016, REQ-017, REQ-020 · **Agent:** frontend-engineer · **Priority:** high · **Complexity:** L
- **Depends on:** BE-004, FE-001
- **File ownership:** `src/lib/nav.ts`, `src/lib/command-palette.ts`, `src/components/CommandPalette.tsx`, `src/components/AppShell.tsx`, `src/routes/_authenticated/route.tsx`, `src/routes/_authenticated/settings_.organization.tsx`, `src/routes/_authenticated/system-health.tsx`, `src/routes/_authenticated/data-retention.tsx`, `tests/unit/nav.test.mjs`, `tests/unit/nav-registry.test.ts`, `tests/unit/command-palette.test.ts`, `tests/unit/shell-layout.test.ts`
- **Acceptance criteria:**
  - REQ-029 AC-4 (navigation part): an admin-only user reaches Settings, System health and Data retention and sees self-service items
  - Settings/System Health/Data Retention pages gate on permissions, not isHrAdmin
  - Alumni: /my-documents opens; every nav surface shows only the four alumni items; no Check In control
  - Header, Manage hubs, palette and guard list the same destinations per role (unit-tested per role)
  - Table-heavy screens use full shell width at 1440 px; form screens stay narrow
  - Unit tests fail on the pre-fix nav behaviour and pass after
- **Validation commands:**
  - CHK-FE-002-UNIT (unit): `bun test tests/unit/nav.test.mjs tests/unit/nav-registry.test.ts tests/unit/command-palette.test.ts tests/unit/shell-layout.test.ts`
- **Expected outputs:**
  - nav registry
  - guard and shell changes
  - page permission gates
  - unit tests
- **Execution status:** PENDING

### QA-002 — Seeded Playwright harness and one-command runner

Create a separate seeded Playwright project: playwright.seeded.config.ts (testDir tests/seeded, timezone Asia/Kolkata, its own webServer started through scripts/e2e/with-local-env.ts on port 8090 with reuseExistingServer false, HTML report to playwright-report/seeded, retries 0). Exclude tests/seeded from playwright.config.ts so the mock suites stay separate (Q-06). Fixtures in tests/seeded/fixtures: real sign-in through /auth per persona with cached storageState, password from env var SEEDED_E2E_PASSWORD falling back to importing DEMO_PASSWORD at runtime (never written to files or reports); a context-level guard that aborts any request to *.supabase.co and fails the test; a response/console guard that fails on 4xx/5xx from the local API or console errors unless allow-listed with an issue ID; helpers for persona tags (@employee, @team-lead, @manager, @hr, @admin, @alumni) and flow annotations (flow: F-...); a serial-group convention for mutating specs; a known-defect helper that wraps test.fail() with an issue ID. scripts/e2e/run-seeded.ts + package.json 'test:seeded': guard → e2e:rebuild → e2e:seed (with test personas) → e2e:preflight (incl. sign-in probes and a same-IST-day check) → playwright with the seeded config, passing extra args through; report grouped by persona tag and flow. Smoke spec tests/seeded/smoke.spec.ts: every persona signs in and Home renders (@smoke).

- **Requirements:** REQ-002, REQ-003, REQ-005, REQ-006, REQ-007, REQ-028, REQ-029 · **Agent:** qa-engineer · **Priority:** critical · **Complexity:** L · **P2 (sensitive)**
- **Depends on:** QA-001, BE-001, BE-002, BE-004, BE-006
- **File ownership:** `playwright.seeded.config.ts`, `playwright.config.ts`, `tests/seeded/fixtures/**`, `tests/seeded/smoke.spec.ts`, `scripts/e2e/run-seeded.ts`, `package.json`, `tests/unit/seeded-harness.test.ts`
- **Acceptance criteria:**
  - REQ-002 AC-1: no seeded file imports createMockJwt or the mock fixtures, and no route replaces Supabase responses
  - REQ-002 AC-2/AC-3: Ananya Sharma signs in for real and Home shows her name; a wrong password stays on /auth with an error
  - REQ-003 AC-1: a request to *.supabase.co fails the test; the run aborts before tests if the guard fails
  - REQ-005 AC-1..AC-3: test:seeded rebuilds and reseeds before running; test-created employees do not survive the next run
  - REQ-006 AC-2: a seed from an earlier IST day causes a re-seed or an abort with a message
  - REQ-007 AC-2: mutating specs use the serial-group convention (enforced by tests/unit/seeded-harness.test.ts scanning spec files)
  - REQ-028 AC-1..AC-3: one command runs preflight, reset and suites and writes an HTML report grouped by persona and flow; CI workflow unchanged
  - REQ-029 AC-2: on a clean stack the seed runs twice successfully and every persona signs in
- **Validation commands:**
  - CHK-QA-002-UNIT (unit): `bun test tests/unit/seeded-harness.test.ts`
  - CHK-QA-002-SEED-TWICE (integration): `bun run e2e:rebuild && bun run e2e:seed && bun run e2e:seed && bun run e2e:preflight`
  - CHK-QA-002-SMOKE (e2e): `bun run test:seeded -- --grep @smoke`
- **Expected outputs:**
  - playwright.seeded.config.ts
  - seeded fixtures
  - run-seeded script and test:seeded
  - smoke spec
- **Execution status:** PENDING

### QA-003 — Seeded suites: authentication/session and permission boundaries

tests/seeded/auth.spec.ts covers REQ-008 AC-1..AC-7 (sign-in, wrong password, set-password rules, expired link, Meenakshi Sundaram first login, 30-minute idle timeout via the Playwright clock, no sign-up on /auth). tests/seeded/permissions.spec.ts covers REQ-017 AC-1..AC-6 using an expected-access table in tests/seeded/data/access-matrix.ts built from spec §4.3 and decision Q-16 (every persona x every route under src/routes/_authenticated/), team scoping for Arjun Mehta, no salary/bank/tax data in pages or responses for personas without salary.view, clear denial (never a blank page or endless loader), and header/hubs/palette agreement. Assertions that hit a known unfixed minor issue use the known-defect helper with its inventory ID; report any new defect with steps.

- **Requirements:** REQ-008, REQ-017 · **Agent:** qa-engineer · **Priority:** critical · **Complexity:** L
- **Depends on:** QA-002, FE-002
- **File ownership:** `tests/seeded/auth.spec.ts`, `tests/seeded/permissions.spec.ts`, `tests/seeded/data/access-matrix.ts`
- **Acceptance criteria:**
  - Every REQ-008 and REQ-017 acceptance criterion has a named test
  - Tests are tagged by persona and annotated with flow IDs
  - No assertion is weakened; known defects use the issue-ID helper
- **Validation commands:**
  - CHK-QA-003-E2E (e2e): `bun run test:seeded -- tests/seeded/auth.spec.ts tests/seeded/permissions.spec.ts`
- **Expected outputs:**
  - auth.spec.ts
  - permissions.spec.ts
  - access matrix
- **Execution status:** PENDING

### QA-004 — Seeded suites: employee and team lead flows

tests/seeded/employee.spec.ts covers REQ-009 AC-1..AC-8; tests/seeded/team-lead.spec.ts covers REQ-010 AC-1..AC-7; click-count budgets REQ-024 AC-1, AC-2, AC-6 are asserted inside the relevant flows. Use the seeded personas named in the requirements. Mutating flows run in serial groups. Known minor defects use the issue-ID helper; report new defects.

- **Requirements:** REQ-009, REQ-010, REQ-024 · **Agent:** qa-engineer · **Priority:** high · **Complexity:** L
- **Depends on:** QA-003, FE-001, FE-003, BE-007
- **File ownership:** `tests/seeded/employee.spec.ts`, `tests/seeded/team-lead.spec.ts`, `tests/seeded/data/employee*.ts`
- **Acceptance criteria:**
  - Every REQ-009 and REQ-010 acceptance criterion and REQ-024 AC-1/AC-2/AC-6 has a named test
  - Tagged and flow-annotated
  - No weakened assertions
- **Validation commands:**
  - CHK-QA-004-E2E (e2e): `bun run test:seeded -- tests/seeded/employee.spec.ts tests/seeded/team-lead.spec.ts`
- **Expected outputs:**
  - employee.spec.ts
  - team-lead.spec.ts
- **Execution status:** PENDING

### QA-005 — Seeded suites: manager flows and the cross-role approval chain

tests/seeded/manager.spec.ts covers REQ-011 AC-1..AC-7; tests/seeded/approval-chain.spec.ts covers REQ-014 AC-1..AC-7, including the timeout escalation by backdating stage_entered_at through a service-role helper and calling the local cron route (REQ-006 AC-3), and REQ-024 AC-3/AC-4. Serial groups for shared requests.

- **Requirements:** REQ-011, REQ-014, REQ-006, REQ-024 · **Agent:** qa-engineer · **Priority:** high · **Complexity:** L
- **Depends on:** QA-004, BE-005
- **File ownership:** `tests/seeded/manager.spec.ts`, `tests/seeded/approval-chain.spec.ts`, `tests/seeded/data/approval*.ts`
- **Acceptance criteria:**
  - Every REQ-011 and REQ-014 acceptance criterion, REQ-006 AC-3 and REQ-024 AC-3/AC-4 has a named test
  - Tagged and flow-annotated
  - No weakened assertions
- **Validation commands:**
  - CHK-QA-005-E2E (e2e): `bun run test:seeded -- tests/seeded/manager.spec.ts tests/seeded/approval-chain.spec.ts`
- **Expected outputs:**
  - manager.spec.ts
  - approval-chain.spec.ts
- **Execution status:** PENDING

### QA-006 — Seeded suites: HR flows and the payroll cycle with second-person publish

tests/seeded/hr.spec.ts covers REQ-012 AC-1..AC-9; tests/seeded/payroll.spec.ts covers REQ-015 AC-1..AC-5 (attention items wording, PF/ESI/PT per the onboarding guide, finalized immutability, second-person PUBLISH by the second HR test persona, statutory exports non-empty and scoped) and REQ-024 AC-5. Payroll runs in one serial group.

- **Requirements:** REQ-012, REQ-015, REQ-024 · **Agent:** qa-engineer · **Priority:** high · **Complexity:** L
- **Depends on:** QA-005, FE-004, BE-007
- **File ownership:** `tests/seeded/hr.spec.ts`, `tests/seeded/payroll.spec.ts`, `tests/seeded/data/payroll*.ts`
- **Acceptance criteria:**
  - Every REQ-012 and REQ-015 acceptance criterion and REQ-024 AC-5 has a named test
  - Tagged and flow-annotated
  - No weakened assertions
- **Validation commands:**
  - CHK-QA-006-E2E (e2e): `bun run test:seeded -- tests/seeded/hr.spec.ts tests/seeded/payroll.spec.ts`
- **Expected outputs:**
  - hr.spec.ts
  - payroll.spec.ts
- **Execution status:** PENDING

### QA-007 — Seeded suites: admin flows and offboarding, F&F and alumni

tests/seeded/admin.spec.ts covers REQ-013 AC-1..AC-6 with the admin-only test persona (decision Q-16); tests/seeded/lifecycle.spec.ts covers REQ-016 AC-1..AC-6 (Gaurav Tiwari clearance, Tanya Kapoor checkpoints, Rahul Deshmukh second-person finalize by the admin-only persona, alumni in-window via the F&F-created alumni, expired window via Harish Pillai after the 90-day alignment, no check-in after last working day). Serial groups for lifecycle changes.

- **Requirements:** REQ-013, REQ-016 · **Agent:** qa-engineer · **Priority:** high · **Complexity:** L
- **Depends on:** QA-006, FE-002
- **File ownership:** `tests/seeded/admin.spec.ts`, `tests/seeded/lifecycle.spec.ts`, `tests/seeded/data/lifecycle*.ts`
- **Acceptance criteria:**
  - Every REQ-013 and REQ-016 acceptance criterion has a named test
  - REQ-029 AC-4 is demonstrated end to end by the admin-only persona
  - Tagged and flow-annotated; no weakened assertions
- **Validation commands:**
  - CHK-QA-007-E2E (e2e): `bun run test:seeded -- tests/seeded/admin.spec.ts tests/seeded/lifecycle.spec.ts`
- **Expected outputs:**
  - admin.spec.ts
  - lifecycle.spec.ts
- **Execution status:** PENDING

### QA-008 — Seeded UI-quality suites and repeatable signed-in sweep

tests/seeded/ui-quality/: (1) sweep.spec.ts turns the analysis sweep into a repeatable run: every persona (including the admin-only test persona) x every reachable route at 390, 820 and 1440 px, light and dark theme, screenshots to test-results, checklist result per page (REQ-018 AC-1). (2) states.spec.ts: delayed and failing data requests via route interception of the local API only for state rendering (REQ-019 AC-1..AC-3). (3) responsive.spec.ts (REQ-020 AC-1..AC-5, including the People & Teams row height and the payroll register scroll affordance). (4) a11y.spec.ts: axe wcag2a/wcag2aa/wcag21a/wcag21aa with 0 critical and 0 serious, focus visibility, status not by colour alone (REQ-021). (5) design.spec.ts: computed-style checks for shadows, radius, gradients, status chips, type scale, dark-theme cells, role palette (REQ-022). (6) copy.spec.ts: product name, no AI wording, banned internal terms, verb-matching confirmations, noindex (REQ-023). Known unfixed minor/cosmetic issues use the issue-ID helper so the suite passes while they are open and flags them when fixed.

- **Requirements:** REQ-018, REQ-019, REQ-020, REQ-021, REQ-022, REQ-023 · **Agent:** qa-engineer · **Priority:** high · **Complexity:** L
- **Depends on:** QA-007
- **File ownership:** `tests/seeded/ui-quality/**`
- **Acceptance criteria:**
  - Every REQ-018..REQ-023 acceptance criterion has a named test
  - Every UI issue in the inventory is either asserted fixed or tracked by the issue-ID helper
  - No weakened assertions
- **Validation commands:**
  - CHK-QA-008-E2E (e2e): `bun run test:seeded -- tests/seeded/ui-quality`
- **Expected outputs:**
  - ui-quality suites
  - sweep screenshots in test-results
- **Execution status:** PENDING

### QA-009 — Issue files, coverage matrix and full seeded run

Following docs/agents/issue-tracker.md and triage-labels.md, file every open issue under .scratch/e2e-verification/issues/ (one markdown file per issue: ID, severity, roles, steps on a freshly seeded stack, expected with source citation, actual, screenshot path, triage label). Include all minor and cosmetic inventory items (REQ-029 AC-5), C-1..C-10 documentation issues (REQ-025 AC-3), verification results for spec items B1-B4, S1-S10, L1-L12 (REQ-025 AC-2) and any new defects reported by QA-003..QA-008; replace provisional IDs in tests/seeded with the filed IDs. Update engineering/issue-inventory.md: mark each blocker/major fixed with its task ID and regression test (REQ-029 AC-1). Write engineering/coverage-matrix.md mapping every flow ID to its tests per role, latest result and linked issues (REQ-027). Add tests/unit/coverage-matrix.test.ts that checks every flow ID in requirements.md appears in the matrix, every seeded test maps to a flow, every issue file has the required fields, and no issue file or report contains the seeded password or a key (REQ-026 AC-2/AC-3). Run the full seeded suite.

- **Requirements:** REQ-025, REQ-026, REQ-027, REQ-029 · **Agent:** qa-engineer · **Priority:** high · **Complexity:** L
- **Depends on:** QA-008, DOC-001
- **File ownership:** `.scratch/e2e-verification/**`, `engineering/coverage-matrix.md`, `engineering/issue-inventory.md`, `tests/unit/coverage-matrix.test.ts`, `tests/seeded/**`
- **Acceptance criteria:**
  - REQ-025 AC-1..AC-5 and REQ-026 AC-1..AC-3 hold for every issue file
  - REQ-027 AC-1/AC-2 hold for the coverage matrix (unit-tested)
  - REQ-029 AC-1: every blocker and major is marked fixed with task and regression test, or deferred by the developer
  - REQ-029 AC-5: every minor and cosmetic issue has a .scratch issue file with a triage label
  - The full seeded run passes (known open defects tracked by issue ID)
- **Validation commands:**
  - CHK-QA-009-UNIT (unit): `bun test tests/unit/coverage-matrix.test.ts`
  - CHK-QA-009-FULL (e2e): `bun run test:seeded`
- **Expected outputs:**
  - .scratch/e2e-verification/issues/*.md
  - engineering/coverage-matrix.md
  - updated issue inventory
  - coverage unit test
  - full run report
- **Execution status:** PENDING
<!-- ai-eos:end tasks -->

## Execution waves

<!-- ai-eos:begin waves -->
- Wave 1: BE-001, QA-001, BE-005, DOC-001, FE-001, FE-003, FE-004
- Wave 2: BE-002, BE-004, BE-006, BE-007
- Wave 3: QA-002, FE-002
- Wave 4: QA-003
- Wave 5: QA-004
- Wave 6: QA-005
- Wave 7: QA-006
- Wave 8: QA-007
- Wave 9: QA-008
- Wave 10: QA-009
<!-- ai-eos:end waves -->

## Test strategy

**Project-wide gates.** Baselines were run 2026-10-30 and all mandatory gates pass before any change.

| Check | Category | Command | Mandatory | Baseline |
|---|---|---|---|---|
| CHK-NODE-BUILD | build | `bun run build` | yes | PASS (EV-0005) |
| CHK-NODE-LINT | lint | `bun run lint` | yes | PASS (EV-0001); 2 hook-dependency warnings |
| CHK-NODE-TYPECHECK | typecheck | `bun run typecheck` | yes | PASS (EV-0002) |
| CHK-NODE-UNIT | unit | `bun run test:unit` | yes | PASS (EV-0004): 1,157 tests |
| CHK-SECRETS | security | `aieos scan secrets --fail-on-findings` | **no** (developer decision) | FAIL (EV-0003): 23 findings, mostly gitignored build output and a stale worktree; `.env` is tracked by git (RISK-013) |

**Task-scoped validation by requirement**

| Requirement | Level | Checks |
|---|---|---|
| REQ-001 | manual review (waiver on DOC-001) | Mechanical cross-check in CHK-QA-009-UNIT |
| REQ-002, 003, 005, 006, 007, 028 | unit + integration + E2E | CHK-QA-001-UNIT, CHK-QA-001-REBUILD, CHK-QA-002-UNIT, CHK-QA-002-SEED-TWICE, CHK-QA-002-SMOKE |
| REQ-004 | unit + integration | CHK-BE-001-UNIT, CHK-QA-001-REBUILD, CHK-QA-002-SEED-TWICE |
| REQ-008, 017 | E2E | CHK-QA-003-E2E; CHK-BE-006-UNIT/INT for no sign-up |
| REQ-009, 010, 024 | E2E | CHK-QA-004-E2E; CHK-QA-005-E2E and CHK-QA-006-E2E for the remaining click budgets |
| REQ-011, 014 | E2E + unit | CHK-QA-005-E2E, CHK-BE-005-UNIT |
| REQ-012, 015 | E2E | CHK-QA-006-E2E |
| REQ-013, 016 | E2E + integration | CHK-QA-007-E2E, CHK-BE-004-INT |
| REQ-018 to 023 | E2E | CHK-QA-008-E2E: sweep, states, responsive, axe, design, copy |
| REQ-025, 026, 027 | unit + E2E | CHK-QA-009-UNIT, CHK-QA-009-FULL |

REQ-029 is checked per fix:

| Fix | Checks |
|---|---|
| Seed | CHK-BE-001-UNIT, CHK-QA-002-SEED-TWICE |
| Column grants | CHK-BE-002-INT |
| Admin role | CHK-BE-004-UNIT, CHK-BE-004-INT, CHK-QA-007-E2E |
| HR stage escalation | CHK-BE-005-UNIT |
| No sign-up | CHK-BE-006-UNIT, CHK-BE-006-INT |
| Seed data | CHK-BE-007-UNIT |
| Leave balances | CHK-FE-001-UNIT |
| Navigation | CHK-FE-002-UNIT |
| Bulk mark | CHK-FE-003-UNIT |
| People table | CHK-FE-004-UNIT |
| End to end | the seeded suites |

**Conventions**

- Every fix has a regression test that fails before the change.
- E2E suites run only through `bun run test:seeded`, which rebuilds and reseeds first.
- Mutating specs use serial groups.
- Known open minor or cosmetic defects are asserted with the known-defect helper (`test.fail()` plus issue ID). The suite stays green while they are open and turns red when one is fixed without updating the test.

**Waivers**

- DOC-001: documentation review.
- FE-004: visual layout. Verified by the QA-008 responsive checks and the analysis screenshots.

**Not applicable:** none of the mandatory categories. Build, lint, typecheck and unit all apply.

## Risks

See `engineering/risks.md` (RISK-001 to RISK-013). Plan-specific:

- **Shared local stack (RISK-004, RISK-003).**
  - Every seeded check rebuilds the database. QA suite tasks are chained so only one runs at a time.
  - Migration tasks use `e2e:migrate` and transaction-scoped integration tests. They run before QA-002, which depends on all three.
  - Checks that touch the stack must be run one at a time by the orchestrator.
  - Another session (`qa-tool-a3`) was active during planning. If it uses the same local stack, coordinate before `/ai-eos:run`.
- **Hosted project reach (RISK-001).** The fail-closed env layer (QA-001) and the context-level `*.supabase.co` abort (QA-002) come before any seeded run. The seed itself refuses remote targets (BE-001).
- **Migration numbering.** 0099, 0100 and 0101 are reserved for BE-002, BE-004 and BE-006, which may finish in any order. `e2e:migrate` is set-based, so a lower number landing later is still applied. The apply-migrations ordering test passes once all three exist.
- **Auth and permission changes (P2).** QA-001, BE-001, BE-002, BE-004, BE-006 and QA-002 need approval with this plan. BE-006 removes the first-user bootstrap. The first admin of a fresh environment then comes from `scripts/grant-admin.ts`.
- **Long E2E chain.** Six suites run one at a time, each about 1–2 minutes of rebuild plus tests. A failing suite blocks the next one and goes through recovery (max 3 attempts).
- **Re-plan 2026-10-31 (developer-approved).**
  - CHK-BE-002-INT, CHK-BE-004-INT and CHK-BE-006-INT now run the test through `bun run e2e:with-local-env bun --no-env-file test …`. The earlier `bun scripts/e2e/with-local-env.ts bun test …` form let bun load `.env`, so the local-env guard refused (fail-closed).
  - BE-006 now also owns `tests/integration/real-db-signup-closed.test.ts`, whose case 3 pinned the first-user bootstrap that 0101 removes. CHK-BE-006-INT runs that file too.
- **Lovable sync.** Nothing is pushed by this plan. When the developer commits, use a short-lived branch and never rewrite pushed history (`AGENTS.md`).
