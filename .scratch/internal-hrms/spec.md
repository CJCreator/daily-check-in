# Internal HRMS: RBAC, Workflows and AI Removal (Spec)

**Status:** Approved direction. Owner decisions recorded in §8 (2026-10-29).
**Tracker:** Local markdown. Split into `issues/NN-<slug>.md` tickets, one per work package in §7.
**Builds on:** `docs/adr/0030-ux-performance-overhaul.md` and `.scratch/ux-performance-overhaul/`, which are in flight and uncommitted.

## 1. Destination

The company runs **all of its HR and attendance work** on this app, internally:

- attendance
- leave
- corrections
- people records
- onboarding and offboarding
- payroll inputs
- reports

To get there:

- **Every decision is a plain, deterministic rule.** No AI features, and no third-party scoring service.
- **Access is permission-based (RBAC).** Each screen, server function and RLS policy asks "does this person hold permission X for this employee?", not "is this person hr_admin?".
- **Every request (leave, correction, cancellation, comp-off) follows one documented state machine.** Transitions are enforced in the database, and every transition is audited.
- **Each role gets one clear journey**, built from the existing design system in `CONTEXT.md`.
- **The app is internal-only.** No marketing landing page, no demo-request funnel.

## 2. Current state (review of 2026-10-29)

### Strengths to keep

- Real depth already exists:
  - multi-stage approval chains with step-in, skip-level and timeout handling
  - leave ledger with accrual and rollover
  - payroll run lifecycle, with published-run immutability in the database
  - PF/ESI/PT and statutory exports (ECR, ESIC, PT, 24Q)
  - F&F settlement with clearances and exit letters
- Strong test assets: 618 unit tests, plus real-Postgres RLS read/write matrix tests (`tests/integration/real-db-*-matrix.test.ts`) and Playwright e2e tests per journey.
- **Every AI path already has a deterministic fallback**, so removing AI is low-risk (see §3).

### Blocking problems

| # | Problem | Evidence |
|---|---|---|
| B1 | **The working tree does not compile.** 8 TS syntax errors. | `src/routes/_authenticated/requests.tsx:450-453` (duplicate `</AppShell> ); }`); `src/routes/_authenticated/employees_.offboarding.tsx:1317-1321` |
| B2 | **The UX overhaul is uncommitted.** 75 changed or new files, including migration `0064_set_based_rls.sql`, ADR 0030 and runbooks. | `git status` |
| B3 | **Lint and tests are not green.** 435 lint errors (433 Prettier auto-fixes); 2 failing unit tests (touch targets on Chains, contrast tokens). | `bun run lint`, `bun test tests/unit` |
| B4 | **Production may lag the migrations.** AUDIT-LEDGER §F/§G records 0039–0059 unapplied on 2026-09-29. The 0060 marker says it was caught up, but that hasn't been verified. | `docs/AUDIT-LEDGER.md`, `scripts/prod-catch-up-0039-0059.sql` |

### Security holes (fix before rollout)

| # | Hole | Evidence |
|---|---|---|
| S1 | **Employees can create leave requests directly with any status, including `approved`.** INSERT is granted to `authenticated`, and the only check is `employee_id = current_employee_id()`. Nothing guards `status`. | `drizzle/migrations/0003_leave_approval_workflow.sql:62,84` |
| S2 | **Employees can delete their own attendance for any past date** (not part of a request, period not locked). This breaks the past-date lockout (ADR-0014). | `src/lib/approvals.functions.ts:1643-1698` |
| S3 | **Any signed-in user can send arbitrary data to the third-party AI service.** | `assessLeaveRiskBatch` / `assessCoverageSeveritiesBatch`, `src/lib/approvals.functions.ts:1703-1739` (auth only, no role check) |
| S4 | **`getRequestStageDetails` checks role only, not scope.** Any lead or manager can read any request's history. | `src/lib/approvals.functions.ts:874-879` |
| S5 | **`listNotificationTemplates` has no role check** and uses the service role, although the table is HR-only. | `src/lib/templates.functions.ts:38-48` |
| S6 | **`payslipDownloadUrl` skips the alumni-window rule** that RLS enforces. | `src/lib/payroll.functions.ts:1673-1676` vs `0042:99-108` |
| S7 | **Some HR writes skip validation and audit.** `authenticated` keeps direct write grants on `user_roles`, `payroll_runs`, `payslips` and `leave_balances`, so HR can write through PostgREST and bypass both. | `0000:41,138-141`, `0004` |
| S8 | **A former team lead keeps attendance-edit rights.** `is_team_lead_of()` has no role check, and removing the role does not clear `teams.lead_employee_id`. | `0013:4`, `src/lib/employee.functions.ts:399-404` |
| S9 | **TS role checks ignore deactivation.** They read `user_roles` directly, skipping the active/archived gate that SQL `has_role` applies. | `src/lib/*.functions.ts` (`requireHr` ×9, `assertHrAdmin` ×3) vs `0042:10` |
| S10 | **Employee names and dates go to the shared Zoho Cliq channel.** The sanitizer only strips "for Capitalised Name". | `src/lib/notify.server.ts:36-39`, `approvals.functions.ts:434,448` |

### Logic bugs that affect pay or balances

| # | Bug | Evidence |
|---|---|---|
| L1 | **Payroll checks SL/AL usage against the CL balance**, which produces spurious loss of pay. | `src/lib/payroll.functions.ts:644-651`, `src/lib/attendance.ts:162-164` |
| L2 | **An override that re-saves a leave code deducts the balance again.** The deduction sits outside the `oldCodeId !== codeId` guard. | `src/lib/approvals.functions.ts:1062-1082` vs `:1087` |
| L3 | **Employees can withdraw approved leave alone**, with no approver and no payroll-lock check, even for a published month. | `src/lib/leave-approval.server.ts:394-441` |
| L4 | **A manager or HR approving at stage 1 shows the request as "approved"** and writes an approved attendance entry while the chain is still pending. | `src/lib/approval.ts:115-129`, `chain-flow.server.ts:55-74` |
| L5 | **The self-approval guard is ignored when a request advances.** If HR is the requester, the request auto-completes. | `leave-approval.server.ts:260-268`, `chain-flow.server.ts:264-272` |
| L6 | **The final stage may carry a timeout**, so a request can be auto-approved with no human decision. | `src/lib/approval.ts:75-85`, `chains.functions.ts:120` |
| L7 | **Multi-punch work sessions break on the 2nd session of a day.** Lookups use `.eq(date).maybeSingle()`, and the original unique key is probably still in place. | `src/lib/worktime.functions.ts:165-170,213-218,266-271`, `0025:42`, `0049:15` |
| L8 | **Week-off rules are hard-coded in three places and disagree** with the configured pattern. | `attendance.ts:225` (Mon–Fri), `leave-application.ts:56,120` (Sat/Sun, 30-day cap), `report.tsx:1063` |
| L9 | **The accrual slot is claimed before the balance update**, so a failed update loses the month for good. | `src/lib/leave-balance.server.ts:447-476` |
| L10 | **Onboarding sets `join_date` from the salary effective date.** `onboardUser` doesn't accept a join date at all. | `src/lib/onboarding.server.ts:200`, `onboarding.functions.ts:9-23` |
| L11 | **There are two offboarding paths.** The legacy `offboardEmployee` bans the user at once, creates no F&F, and withdraws approved leave without restoring balance. | `src/lib/employee.functions.ts:725-847` |
| L12 | **Leave decisions are not atomic.** Approve → event → attendance sync → balance runs as separate writes with no rollback. | `leave-approval.server.ts:323-347` |

### Built but not connected (decide whether to wire up or remove)

- **TDS engine** (`src/lib/tax.ts`, Form 16, `employee_tax_declarations`, `payroll_ytd_accumulators`). Payroll uses a flat `monthly_tds` instead (`payroll.functions.ts:809`).
- **Payouts and general ledger** (`src/lib/payout.ts`, `src/lib/gl.ts`, tables from 0051/0058). No server function or screen uses them.
- **Timekeeping extras**: overtime/night/rounding (`src/lib/worktime.ts:343-700`), `work_patterns` and `work_session_corrections`. These exist only as schema and tests.
- **Unused components**: `components/home/ApprovalInbox.tsx`, `ChainIssues.tsx` and `WorkClock.tsx` are imported nowhere.
- **`manager_teams` has no screen.** Nobody can say which teams a manager manages without SQL.

## 3. AI removal inventory

Every AI call goes through `src/lib/typesafe.server.ts` (`@typesafe-ai/sdk`, `TYPESAFE_API_KEY`). It returns `null` when the key is unset, and each caller then falls back to its deterministic rules.

| Module | Sends off-site | Becomes |
|---|---|---|
| `leave-risk.server.ts` | Free-text leave notes (may contain medical details) | **Delete.** The UI shows a neutral "Note attached" chip with the note text. No sentiment, no risk score. |
| `coverage-severity.server.ts` | Team counts | **Delete.** A plain rule: "{n} of {teamSize} out that day", from the existing `getCoverageConflictMetrics` (`approval.ts:286`). |
| `blocker-triage.server.ts` | Employee name and blocker kind | **Delete.** A fixed next step per blocker kind:<br>• Missing salary → "Set salary or record zero pay"<br>• Pending leave → "Waiting on {approver} since {date}", with a link to that request.<br>The labels must match the buttons offered. |
| `override-integrity.server.ts` | Actor roles, dates, reason text | **Delete the scoring.** Store plain rule tags in the audit metadata: `self_edit`, `older_than_60_days`, `during_draft_run`. Fix the inverted `isPayrollRunOpen: lockedState.hasLockedRun` (`approvals.functions.ts:1116,1437`). |
| `typesafe.server.ts`, `package.json` | n/a | Delete the module, remove `@typesafe-ai/sdk`, drop `TYPESAFE_API_KEY`, delete `tests/unit/typesafe-opportunities.test.ts`. |

**"Automated" or "smart" wording and UI to remove:**

| Item | Location | Change |
|---|---|---|
| "Automated 1-Click Leave Presets" | `requests.tsx:215-278` | Submits casual leave with no confirmation. Remove. |
| "Automated Schedule Advice" | `CockpitHome.tsx:555-570` | Hard-coded 9:30/6:30. Replace with "Shift {start}–{end}" from the shift settings. |
| "Quick Presets" | `AdaptiveLeaveSheet.tsx:194-196` | Make these plain date shortcuts. Rename the component `LeaveRequestSheet`. |
| "Bulk automated sign-off" audit comment | `approvals.tsx:1123` | Change to "Bulk approved". |
| Fake "live" pulses | `report.tsx:1014`, `employees.tsx:573`, `payroll-runs.tsx:484`, `HrWorkHoursDashboard.tsx:302` | Remove. |
| Emoji toasts | `CockpitHome.tsx:258-302` | Remove. |
| Sparkles icons | `CommandPalette.tsx:15`, `report.tsx:11`, `payroll-runs.tsx:13`, `employees.tsx:4`, `HrWorkHoursDashboard.tsx:24` | Remove. |
| Scheduler jargon: "Automated timeout sweep", "Run Sweep Now" | `system-health.tsx:288,327` | Rename to "Daily approval timeout check (06:50 IST)", matching the `20 1 * * *` UTC schedule in 0057. |

**Guardrail:** add a unit test that fails if `@typesafe-ai` or the copy patterns above reappear in `src/`.

## 4. Target RBAC model

### 4.1 Principles

1. **Permission = capability. Scope = relationship.** A permission says *what* someone may do, and its scope says *for whom*:
   - `self`: own records only
   - `team`: teams the person leads, through `teams.lead_employee_id`
   - `managed`: teams the person manages, through `manager_teams`, plus skip-level reports
   - `org`: everyone
2. **One check, everywhere.** In SQL, `public.can(_perm text, _employee uuid default null)`. In TS, `requirePermission(perm, employeeId?)` as server-function middleware, and `useCan(perm)` for the UI. Both read the same `role_permissions` table, so they cannot drift apart.
3. **Deactivated means denied.** `can()` applies the active/archived gate from `has_role` (0042), and so does the TS check (fixes S9).
4. **No direct table writes from the browser for governed data.** Revoke INSERT/UPDATE/DELETE from `authenticated` wherever the app already writes through server functions (fixes S1 and S7).
5. **Navigation comes from permissions.** One `NAV` table, where each item declares `requires: Permission`. It feeds the header, the Manage hubs, the command palette and `canReachPath`, replacing today's three models (`nav.ts`, `command-palette.ts:60-95`, `getManageHubs`).

### 4.2 Roles

There are five roles (D2). Roles become rows in a `roles` table, not a Postgres enum, so the matrix is data. Because checks are made against **permissions**, not role names, a separate `payroll` or `auditor` role can be added later as a data change, with no code change.

| Role | Who | Notes |
|---|---|---|
| `employee` | Everyone | Self-service |
| `team_lead` | Leads one team | Scope `team` |
| `manager` | Manages 1..n teams | Scope `managed` |
| `hr` | HR operations **and payroll** | People, leave, attendance, policies, salaries (including bank and tax details, D3), payroll runs, statutory exports, F&F |
| `admin` | System administrator | Roles and access, org settings, integrations, system health, audit log |

**Migration:** every current `hr_admin` gets `hr` + `admin`, so effective access is unchanged on day one. Admin can then remove `admin` from HR staff who don't need it. The `hr_admin` enum value stays readable for historical rows: `leave_request_events.actor_role` and `approval_chain_stages.approver_role`. Chain stages move to the new role keys.

### 4.3 Permission catalogue and default matrix

✓ = granted at the scope shown in the Permission column; `team` = led team, `managed` = managed teams, `org` = everyone.

| Permission | employee | team_lead | manager | hr | admin |
|---|:-:|:-:|:-:|:-:|:-:|
| `attendance.mark` (self) | ✓ | ✓ | ✓ | ✓ | ✓ |
| `leave.apply` (self) | ✓ | ✓ | ✓ | ✓ | ✓ |
| `regularization.request` (self) | ✓ | ✓ | ✓ | ✓ | ✓ |
| `reimbursement.claim` (self, Phase 6) | ✓ | ✓ | ✓ | ✓ | ✓ |
| `payslip.view` (self) | ✓ | ✓ | ✓ | ✓ | ✓ |
| `documents.view` (self, Phase 6) | ✓ | ✓ | ✓ | ✓ | ✓ |
| `people.view` | | team | managed | org | |
| `attendance.correct` | | team | managed | org | |
| `request.approve` (leave / regularization / cancellation / reimbursement) | | team | managed | org (step-in) | |
| `reports.attendance` | | team | managed | org | |
| `worktime.view` | | team | managed | org | |
| `people.edit` | | | | org | |
| `people.onboard` | | | managed | org | |
| `people.offboard` | | | | org | |
| `teams.manage` (teams, leads, manager_teams) | | | | org | |
| `leave.balance.adjust` (reason required) | | | | org | |
| `policies.manage` (codes, chains, holidays, leave rules, shifts, week-offs, exit policy) | | | | org | |
| `documents.manage`, `letters.issue`, `assets.manage` (Phase 6) | | | | org | |
| `reports.hr` (headcount, attrition, utilization; Phase 6) | | | | org | |
| `announcements.send` | | | | org | ✓ |
| `salary.view` (salary, bank, tax identifiers) | | | | org | |
| `salary.edit` | | | | org | |
| `payroll.run` (create, calculate, resolve blockers) | | | | org | |
| `payroll.publish` / `fnf.settle` (second person, §5.4) | | | | org | ✓ (confirm only) |
| `statutory.export` | | | | org | |
| `roles.assign` | | | | | ✓ |
| `settings.manage` (company profile, payslip template, notification templates, integrations, data retention) | | | | | ✓ |
| `system.health` | | | | | ✓ |
| `audit.view` | | | | | ✓ |

### 4.4 Implementation sketch

- **Tables:** `roles(key, label)`, `permissions(key, description, scopes)`, `role_permissions(role_key, permission_key, scope)`, and `user_roles(user_id, role_key)` with a foreign key to `roles` (and to `auth.users`).
- **SQL:** `can(_perm, _employee)`. It resolves the caller's widest scope for `_perm`, then checks the relationship with the existing helpers (`current_employee_id`, `accessible_employee_ids`, `can_manage_employee`, `is_team_lead_of` with an added role check). Rewrite the ~40 `has_role(...,'hr_admin')` policies and the 35 `is_admin()` uses to call `can()`.
- **TS:** delete the 12 copies of `requireHr` / `assertHrAdmin`, and replace the 276 inline `roles.includes(...)` checks in 35 files with `requirePermission` / `useCan`. `approval-authority.ts` maps stages to permissions instead of role literals.
- **Admin screens:**
  - Settings → **Roles & access**: read-only matrix view, assign roles to people, assign `manager_teams`, plus a grant history.
  - **Audit log** viewer for `audit.view`: filter by actor, entity and date.
- **Audit:** every role grant (including during onboarding, `onboarding.server.ts:241`), balance adjustment, employee master edit, payroll calculate/finalize/publish, statutory export and F&F step writes an `audit_logs` row. Audit write failures on these paths are fatal (`critical: true`). Add a trigger that blocks UPDATE/DELETE on `audit_logs`, even for the service role.
- **Tests:** extend `real-db-read-matrix` / `real-db-write-matrix` so that every (role × permission × scope) cell has an expected outcome. Add a TS test that the `NAV` table and `canReachPath` agree with the matrix.

## 5. Target workflows (state machines)

### 5.1 One request engine

Leave, **attendance regularization** (new), **leave cancellation** (new) and **comp-off claim** (new) share one engine:

- `approval_chains` gets a `request_type` column (`leave`, `regularization`, `cancellation`, `comp_off`) next to the existing code and team scoping.
- Status transitions happen only inside one SQL function, `transition_request(id, action, comment)`. In a single transaction it:
  - checks `can('request.approve', owner)`
  - updates the row with compare-and-set
  - writes the event
  - syncs attendance
  - moves the balance
  - queues notifications

  This fixes L12. The browser gets no INSERT/UPDATE on request tables (fixes S1).

```
draft? ─▶ submitted ─▶ in_review(stage k) ─▶ approved
                │              │  ├─▶ rejected   (reason required)
                │              │  └─▶ escalated  (timeout; never on the final stage — L6)
                └─▶ withdrawn  (owner, before final approval)
approved ─▶ cancellation request ─▶ cancelled   (needs an approver; blocked once the payroll period is finalized — L3)
```

**Rules:**

- **"Approved" means the last stage approved** (fixes L4). A higher role stepping in approves *its* stage. A separate, audited "Approve and complete" action finishes the chain.
- **Never route a stage to the requester.** If no other approver exists, escalate to the next tier, ending at `admin` (fixes L5). A stuck HR stage notifies `admin` instead of silently hitting `break` (`chain-flow.server.ts:214-223`).
- **Balance movements use the code's `day_weight`**, never the hard-coded `weightOf` (`attendance.ts:94`).
- **WFH punches go through the chain** like any other request (`approvals.functions.ts:1569-1577`).
- **Delegation:** an approver can set an out-of-office delegate with a date range.

### 5.2 Attendance day

```
unmarked ─▶ marked (self, today only, IST) ─▶ corrected (approver, audited, reason required)
   │                                              ▲
   └─(past day)─▶ regularization request ─────────┘   (employee asks; approver decides)
locked once a payslip covering the date is finalized
```

- **Employees cannot clear past days** (fixes S2). "Ask your team lead" (`mark.tsx:754-767`) becomes **Request correction**.
- **Overrides deduct the balance only when the code actually changes**, and restore it when a leave code is replaced (fixes L2). Batch overrides require a reason and write one audit row per cell.
- **One week-off source**, `resolveWeekOff(employee, date)` from the configured patterns, used by attendance, the leave preview, the report shading and payroll (fixes L8).
- **Punches respect the join date and last working day.**

### 5.3 Work sessions

**One check-in and one check-out per day, plus breaks (D5).**

- Drop the multi-punch code paths: `punch_sequence` handling and the unused `work_session_corrections` / `work_patterns` tables, unless they are reused by the regularization request. Keep or restore a single `UNIQUE(employee_id, date)` (fixes L7).
- **Overnight shifts:** the session belongs to the shift's start date, so checkout after midnight finds yesterday's open session.
- **The hourly sweep closes any open session past shift end plus grace**, including yesterday's day-shift sessions.
- The overtime/night/rounding code in `worktime.ts:343-700` stays test-only until someone needs overtime pay; it is not in this plan.

The hard-coded "Standard Shift: 8h 30m" (`HrWorkHoursDashboard.tsx:299`) and `PRESENT_CODES` (`worktime.server.ts:21`) come from settings.

### 5.4 People lifecycle and payroll

- **Onboarding:** `invited → active`.
  - Separate the join date from the salary effective date (fixes L10).
  - Roll back the auth user if the role grant fails.
  - Add an onboarding checklist and a probation end date (optional; §7).
- **Offboarding:** `active → notice_period → clearance_pending → settlement_drafted → settled_and_archived`, with **one path only**: delete the legacy `offboardEmployee` (fixes L11).
  - Check that each clearance belongs to its settlement.
  - **Alumni access (D6).** At settlement, replace the permanent auth ban (`fnf.functions.ts:1011-1015`) with an `alumni` state. An alumni user can reach only payslips, exit letters and profile, and only for `alumni_portal_days` (90). After that, a daily job bans the login. RLS already models the window (`alumni_access_active`, 0042:83); fix `payslipDownloadUrl` to apply it too (S6).
- **Payroll:** `draft → calculated → finalized → published`.
  - Make *finalized* immutable in the database, not only *published*.
  - Calculate, finalize and publish all write audit rows.
  - **Publish and F&F finalize need a second person (D11).** One HR user prepares; a *different* HR or Admin user confirms. The check is done in the database against `auth.uid()` and the preparer's id stored on the run, not ids the client supplies. (The payout table's existing four-eyes check at `0051:20`, `0058:22` goes away with the payout module, D10.)
  - Fix L1: check each leave code against its own balance.
  - **TDS (D10).** Pass the `taxProfile` into `calculatePayrollRun` (`payroll.functions.ts:809`) so TDS comes from `src/lib/tax.ts` and each employee's declarations, with the flat `monthly_tds` kept only as an HR override. Add an employee tax-declaration screen (regime choice, investment declarations) and Form 16 download. Delete `payout.ts` and `gl.ts` with their tables (0051/0058), after moving `sanitizeCsvField` (used by `payroll-reports.ts:7`).
- **Balances:** accrue in one transaction (fixes L9), prorate for joiners and leavers, and require a reason plus an audit row for manual adjustments. Comp-off needs approval, minimum hours and an expiry.

## 6. Target user flows (by role)

**Every role, including HR and admins, is also an employee** (`CONTEXT.md`). Navigation is built from permissions; every role gets the employee items, plus:

| Role | Primary navigation | Daily job, in actions |
|---|---|---|
| Employee | Home · Attendance · Leave · Payslips · Profile | Check in: 1 action. Apply leave: ≤3. Request correction: ≤3. |
| Team lead / Manager | + **Team** (today roster, approvals, team calendar, team report) | Approve: 1 action + undo. Fix a missing day: ≤3. |
| HR | + **People** (directory, onboard, offboard, documents, assets) · **Leave & Attendance** (balances, corrections, reports) · **Payroll** (runs, salaries, statutory exports, F&F, reimbursements) · **Policies** · **Reports** | Onboard: one form. Balance adjustment: reason required. Payroll run: ≤5 actions, excluding blocker fixes. |
| Admin | + **Admin** (roles & access, organization, notifications, integrations, data retention, system health, audit log) | Confirm payroll publish / F&F as the second person. |

**Screen-level changes** (evidence in the 2026-10-29 review):

1. **Shared page states.** One `<QueryState>` wrapper for loading, error and empty. Nine screens currently show "All caught up" or empty tables while loading or after a failure (e.g. `approvals.tsx:1036`).
2. **One leave flow.** `LeaveRequestSheet` everywhere: Home, Leave, a future day on Attendance, and the command palette.
   - Remove the paint brush/eraser (`mark.tsx:541-599`), the per-day leave submit (`mark.tsx:210`) and the 1-click presets.
   - Multi-day leave shows as one row with a date range, not N rows.
3. **Simpler Home.**
   - A "Me" block: check-in card, my month, balances.
   - A "Team" block for approvers: one roster with unmarked people first, bulk mark **with confirmation**, and approval links that open the specific request.
   - Remove the duplicate unmarked list (`home.tsx:158-159`), the dead-end day click (`CockpitHome.tsx:614-637`) and the jargon ("Operational Hub", "Rolling 10-Day Attendance Matrix").
4. **Policies in one place.** Shifts (now in Work Hours), leave rules and exit policy (now in Settings) and balance adjustments (now in System Health) move under Policies or Leave & Attendance. System Health's database internals (`system-health.tsx:770-777`) become admin-only.
5. **Settings saves per tab.** The header "Save Settings" saves only the profile (`settings_.organization.tsx:455-464`).
6. **Internal-only.**
   - `/` redirects to `/home` or `/auth`.
   - Delete `components/landing/*`, the `demo-request*` files, the Zoho demo notification and the `demo_requests` table. Mark all pages `noindex`.
   - Remove "Request a demo" (`auth.tsx:261-270`) and "Back to CheckInDaily".
   - Use **one product name** (today: "CheckInDaily", "Attendance Tracker", "Attendance & Payroll").
   - Fix the alumni link to `/` (`mark.tsx:424`).
7. **Auth: email and password only (D7).**
   - Set-password gets a confirm field, shows its rules up front, uses the right copy for a reset vs an invite (`set-password.tsx:80-81`) and offers "send a new link" when expired.
   - Use one password minimum, 8 (today it is 6 at `auth.tsx:218` and 8 at set-password).
8. **Design system and file size.**
   - Use `StatusChip`/`StatRow` everywhere, with no `shadow-xs` on page content and consistent labels.
   - Split route files over 1,000 lines into `src/features/<area>/`: settings 2,098, payroll-runs 1,658, employees 1,574, report 1,517, approvals 1,468, HrWorkHoursDashboard 1,417, system-health 1,302, offboarding 1,322.

## 7. Phased plan

Sizes: S ≈ ≤1 day, M ≈ 2–4 days, L ≈ 1–2 weeks. Each work package becomes one ticket.

### Phase 0: Stabilize (S–M)

| WP | Work | Done when |
|---|---|---|
| 0.1 | Fix B1 syntax errors; run `prettier --write`; fix the 2 failing tests | `typecheck`, `lint` and `test:unit` are green |
| 0.2 | Commit the in-flight UX overhaul on a branch; decide whether `0064_set_based_rls.sql` ships | Clean tree; migration status recorded |
| 0.3 | Verify production schema and cron (`scripts/verify-production.sql`, the 5 cron jobs, `app_config.app_base_url`); regenerate `src/integrations/supabase/types.ts` | Checklist in AUDIT-LEDGER §G closed |

### Phase 1: Security holes (M)

| WP | Work | Done when |
|---|---|---|
| 1.1 | S1: revoke INSERT on `leave_requests` from `authenticated`; add a status CHECK constraint | A real-DB test shows the direct insert is refused |
| 1.2 | S2: `clearAttendanceEntry` only for today (IST) | Unit and e2e tests |
| 1.3 | S4–S6: scope checks on stage details and templates; alumni window on payslip URLs | Matrix tests |
| 1.4 | S7: revoke direct browser writes on `user_roles`, `payroll_runs`, `payslips`, `leave_balances` | Write-matrix tests |
| 1.5 | S8–S9: role check in `is_team_lead_of`; clear the lead pointer on role removal; active gate in the TS check | Tests |
| 1.6 | S10: Cliq messages carry no names, only "1 request waiting", with a deep link | Unit test on the sanitizer |

### Phase 2: Remove AI (S–M)

| WP | Work | Done when |
|---|---|---|
| 2.1 | Delete the 5 TypeSafe modules, the 2 batch server functions and the SDK; replace them with the deterministic rules in §3 | No `@typesafe-ai` in the repo; guardrail test passes |
| 2.2 | Delete the unused `ApprovalInbox`, `ChainIssues` and `WorkClock` | Build green |
| 2.3 | Remove "Automated" presets and copy, fake pulses, Sparkles and emoji toasts; fix the "Bulk automated sign-off" comment | Copy guardrail passes |

### Phase 3: Permission-based RBAC (L)

| WP | Work | Done when |
|---|---|---|
| 3.1 | Schema: `roles`, `permissions`, `role_permissions`, `user_roles.role_key`; `can()` function; migrate `hr_admin` → hr + admin | Migration replays clean; matrix tests pass unchanged |
| 3.2 | Rewrite RLS policies onto `can()` (domain by domain: attendance, leave, people, payroll, config) | Read/write matrix tests per role × scope |
| 3.3 | TS: `requirePermission` middleware; delete the 12 HR-check copies; replace the inline `roles.includes` checks | `grep roles.includes` only in `rbac.ts` |
| 3.4 | Single `NAV` table driving the header, hubs, palette and `canReachPath` | The nav and the matrix agree (test) |
| 3.5 | Roles & access screen (matrix view, role assignment, `manager_teams` assignment, grant history) | Admin can do everything without SQL |
| 3.6 | Audit hardening (§4.4) and the audit log viewer | Every sensitive action leaves a row; UPDATE/DELETE blocked |

### Phase 4: Workflow correctness (L)

| WP | Work | Done when |
|---|---|---|
| 4.1 | Atomic `transition_request` SQL function; route leave decisions, sweeps and withdraw through it (L4, L5, L6, L12) | Concurrency and partial-failure tests |
| 4.2 | Leave cancellation as an approved request with a payroll-lock check (L3) | e2e |
| 4.3 | Attendance regularization request (new request type) replacing "Ask your team lead" | e2e: employee → lead → corrected day |
| 4.4 | Override fixes: balance only on change, restore on replacement, per-cell audit, reason required (L2) | Unit tests |
| 4.5 | One week-off resolver (L8); join/exit bounds on punches | Unit tests across patterns |
| 4.6 | Payroll: per-code balance check (L1); finalized immutability in the DB; audit rows; second-person confirm on publish and F&F (D11) | Payroll test suite plus a real-DB trigger test; the preparer cannot confirm their own run |
| 4.6b | Delete the payout and GL modules and tables (D10) | No references to `payout_*` / `gl_*` remain; migration replays clean |
| 4.7 | Balances: atomic accrual (L9), proration, reason-required adjustments, comp-off rules | Unit tests |
| 4.8 | Onboarding join date (L10), auth-user rollback; delete legacy offboarding (L11); clearance ownership check; alumni state with a 90-day window instead of the ban at settlement (D6) | e2e 01/09 updated; an alumni user can download payslips on day 89 and cannot sign in on day 91 |
| 4.9 | Work sessions: one per day, overnight checkout, sweep closes stale sessions (D5, L7) | e2e: check in, break, check out; overnight shift |

### Phase 5: User flows and look (L)

| WP | Work | Done when |
|---|---|---|
| 5.1 | `<QueryState>` on every query-driven screen | No screen shows an empty state while loading or on error |
| 5.2 | One leave flow (`LeaveRequestSheet`); remove the brush, per-day submit and presets | Click budget: apply leave ≤3 |
| 5.3 | Home redesign ("Me" / "Team"), bulk mark with confirmation, deep links to requests | Click budgets in `docs/ci-budgets.md` |
| 5.4 | Policies consolidation; admin-only system internals; per-tab saves | IA matches §6 |
| 5.5 | Internal-only: remove the landing page and demo flow, `/` redirect, noindex, one product name, auth/set-password fixes | e2e 10 replaced by a redirect test |
| 5.6 | Split oversized route files into `src/features/*`; apply design-system primitives | No route file > 600 lines |

### Phase 6: New HR capabilities (all chosen by the owner, D8)

Ordered so that each one builds on the one before it. Each is a new permission set in §4.3, a migration with RLS, and real-DB matrix tests.

| WP | Capability | Builds on | Done when |
|---|---|---|---|
| 6.1 | **HR reports**: headcount, joiners/leavers, attrition, leave utilization, attendance exceptions; CSV export | Existing data only | HR sees each report for any month; numbers match a hand count on seed data |
| 6.2 | **TDS engine wiring** (D10): tax declarations screen, regime choice, TDS from `tax.ts`, Form 16 | Payroll (4.6) | A payroll run computes TDS from declarations; Form 16 downloads for a published year |
| 6.3 | **Employee documents**: per-employee storage (ID proofs, certificates, contracts) in a private bucket, document types, expiry dates and reminders | Supabase Storage policies (pattern from payslips, 0010/0042) | Employee sees own documents; HR manages all; expiry notification fires |
| 6.4 | **HR letters**: offer, appointment, experience and relieving letters from templates on the company letterhead; issued letters are stored as documents | 6.3, `pdf.server.ts`, company profile (ADR-0017) | HR issues a letter; it appears in the employee's documents |
| 6.5 | **Onboarding checklist and probation**: task templates per new hire (accounts, equipment, documents), probation end date with a review reminder | 6.3, onboarding (4.8) | A new hire's checklist is created at onboarding; probation reminder reaches the manager |
| 6.6 | **Asset register**: assets, assignment history; open assets become exit clearance items | Offboarding clearances (0019) | An unreturned laptop blocks clearance until returned or recovered |
| 6.7 | **Reimbursements**: claim with receipt, approval through the request engine, paid through the next payroll run | Request engine (4.1), payroll (4.6), documents (6.3) | Approved claim appears as an earning on the payslip |
| 6.8 | **Holiday calendars per location**: `locations` table, employee location, holidays scoped to a location; payroll and leave use the employee's calendar | Holidays, payroll | Two offices with different holidays get correct payable days |
| 6.9 | **Data retention**: retention periods per record type (set by Admin), with a scheduled archive/purge job that respects statutory minimums | Audit (3.6), cron | Dry-run report, then purge; payroll and statutory records kept for their legal period |

### Phase 7: Rollout

1. Seed real teams, leads and manager assignments through the new Roles & access screen, and import employees with the bulk upload.
2. Load opening leave balances as audited adjustments.
3. Pilot with HR plus one team for one payroll month, running alongside the current process. Compare payable days per employee.
4. Cut over. Keep a dated runbook in `docs/runbooks/`.

## 8. Owner decisions (recorded 2026-10-29)

| # | Question | Decision | Effect on the plan |
|---|---|---|---|
| D1 | Uncommitted UX overhaul | **Fix and keep it** | Phase 0 fixes the 8 syntax errors and commits it on a branch; this plan builds on it |
| D2 | Role set | **5 roles**: employee, team lead, manager, HR (includes payroll), admin | §4.2–4.3. No separate payroll or auditor role; can be added later as data |
| D3 | Can HR see salaries and bank details? | **Yes, all HR** | `salary.view` granted to `hr` |
| D4 | Payroll in this app? | **Keep payroll in-app** | Phases 4.6 and 6.2 |
| D5 | Clock-in model | **One check-in/out per day**, plus breaks | §5.3, WP 4.9; multi-punch code removed |
| D6 | Access after final settlement | **90-day payslip access** | §5.4, WP 4.8; alumni state replaces the ban |
| D7 | Sign-in | **Email and password only** | §6 item 7; no SSO work |
| D8 | New HR capabilities | **All eight**: documents, letters, reimbursements, HR reports, onboarding checklist, asset register, location holidays, data retention | Phase 6 (6.1–6.9) |
| D9 | Lovable editor | **Keep using Lovable alongside code** | §9 working agreement |
| D10 | TDS engine, payouts, GL | **Wire up TDS; delete payouts and GL** | §5.4, WP 4.6b and 6.2 |
| D11 | Second-person approval for payroll publish and F&F | **Yes: a different HR or Admin user confirms** | §5.4, WP 4.6 |

## 9. Working agreement: Lovable and code in parallel (D9)

Lovable commits straight to the connected branch (`main`), and the large phases here touch many files, so:

1. **Short-lived branches.** Each work package is its own branch and PR, merged within a few days. Rebase on `main` before merging.
2. **Announce hot files.** While a WP is open, avoid Lovable edits to the files it lists. Phase 3 (RBAC) touches `src/lib/nav.ts`, `src/lib/roles.ts`, `src/components/AppShell.tsx`, every `*.functions.ts` and many routes; schedule it for a quiet week.
3. **Migrations come from code only.** Lovable must not create migrations while Phases 1, 3 and 4 are open, because they renumber and rewrite policies.
4. **Never rewrite pushed history** (per `AGENTS.md`). No force-push, rebase or squash of commits already on `main`.
5. **Keep the Lovable glue** (`previewAuthStorage.ts`, `lovable-error-reporting.ts`, `@lovable.dev/vite-tanstack-config`). It only acts inside the Lovable editor preview.
6. **CI is the gate for both.** Lint, typecheck, unit, real-Postgres and e2e must pass on every PR, whether the change came from Lovable or from code.

## Comments
