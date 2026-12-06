# Attendance & Payroll — Project Documentation

Sourced from the live codebase and the live database schema/policies on 16 Sep 2026.
Where this document and an existing doc disagree, the disagreement is flagged inline as
**[DIVERGENCE]** and the code is treated as the truth.

> **Snapshot notice (2026-09-29).** This reference describes the system as it stood on 16 Sep 2026. Since then the schema has grown from migration 0030 to 0059 (tax engine, bank and personal
> data, granular timekeeping, payouts and general ledger, and a round of security hardening). Where
> this document conflicts with `docs/AUDIT-LEDGER.md` or `docs/TECHNICAL-AUDIT-AND-REMEDIATION.md`,
> those win. In particular, Section 2 (role matrix) predates the migrations that restricted managers
> (0054, 0055), and Sections 8 (Known Gaps) and 9 (Testing / Verification Status) are superseded.

Companion documents (referenced, not duplicated here):

| Document                                                                      | Holds                                                |
| ----------------------------------------------------------------------------- | ---------------------------------------------------- |
| `CONTEXT.md`                                                                  | Domain glossary, design-system rules, UX conventions |
| `docs/adr/0001`–`0029`                                                        | Accepted architecture decisions                      |
| `docs/runbooks/admin-recovery.md`                                             | Break-glass admin restore procedure                  |
| `.scratch/role-based-access/`                                                 | Wayfinder access-model tickets (01–15)               |

---

## 1. Overview

A single-tenant operational system for daily attendance, leave approval and monthly
payroll for an Indian employer. Built on TanStack Start (React 19, Vite) with a Supabase
Postgres backend; all authorization is enforced by row-level security and
`SECURITY DEFINER` functions in the database.

Personas:

| Persona            | Source of the role                                           | Core job                                                      |
| ------------------ | ------------------------------------------------------------ | ------------------------------------------------------------- |
| Employee           | default for every account                                    | Mark own attendance, request leave, view payslips             |
| Team Lead          | `teams.lead_employee_id` + `team_lead` role                  | Approve/edit for one assigned team                            |
| Manager            | `manager_teams` + `manager` role                             | Same across several teams, plus people admin                  |
| Skip-Level Manager | `employees.skip_level_manager_id` (relationship, not a role) | Out-of-band override for their skip-level reports             |
| HR / Admin         | `hr_admin` role                                              | Org-wide everything: codes, chains, holidays, salary, payroll |

Core principle: self-service attendance, hierarchy-based configurable approval, and
deterministic payroll. **No AI features anywhere** — every number is computed by explicit
formulas in `src/lib/payroll.ts`.

---

## 2. Role & Permission Matrix

Two layers exist. `canReachPath` (`src/lib/nav.ts:109-161`), called from the single guard
in `src/routes/_authenticated/route.tsx:31`, decides which URL a browser may open — this
is ergonomics. The authoritative layer is RLS.

### 2.1 Role × screen/action

| Role           | Screen / action                                                        | Allowed                                   | Enforced by                                                                              |
| -------------- | ---------------------------------------------------------------------- | ----------------------------------------- | ---------------------------------------------------------------------------------------- |
| all            | `/home`, `/mark`, `/requests`, `/my-payslips`, `/profile`, `/holidays` | yes                                       | `basePaths` (nav.ts:118) + per-table RLS                                                 |
| Employee       | mark own attendance                                                    | scoped: self, today only (Asia/Kolkata)   | `can_edit_attendance` self-clause                                                        |
| Employee       | edit past day                                                          | no                                        | `can_edit_attendance` (date clause)                                                      |
| Employee       | view own payslip                                                       | scoped: only when run is `published`      | `payslips` policy + `run_is_published`                                                   |
| Employee       | see other employees                                                    | no                                        | `can_view_employee`                                                                      |
| Team Lead      | `/approvals`, act on `team_lead` stages for own team                   | scoped                                    | `canActOnStage` (server) + `is_team_lead_of`                                             |
| Team Lead      | `/report`                                                              | edit for own team                         | `canEditReport` (nav.ts) + `can_edit_attendance` (scoped to team) + server verification  |
| Team Lead      | salary / payroll / codes / chains                                      | no                                        | `canReachPath` + `has_role('hr_admin')` policies; bulk-salary upload revoked (ticket 13) |
| Manager        | `/employees`, `/onboard`, bulk upload                                  | scoped to managed teams                   | `can_manage_team`, `can_manage_employee`                                                 |
| Manager        | edit attendance in managed teams                                       | scoped                                    | `can_edit_attendance` → `can_manage_team`                                                |
| Manager        | act on `team_lead` and `manager` stages                                | scoped                                    | `canActOnStage`                                                                          |
| Manager        | `attendance_codes` write                                               | no                                        | restricted to `has_role('hr_admin')` in migration 0016                                   |
| Manager        | payroll, salary rules, chains                                          | no                                        | `has_role('hr_admin')`                                                                   |
| Skip-Level Mgr | `/approvals` even without a role                                       | yes                                       | `skipLevelOverride` flag (route.tsx:22)                                                  |
| Skip-Level Mgr | override approve/reject, edit attendance for skip-level reports        | scoped to `skip_level_manager_id` matches | `can_override` (additive `OR` in RLS) + server check                                     |
| HR / Admin     | everything                                                             | yes                                       | `has_role(auth.uid(),'hr_admin')` is a bypass branch in every helper                     |

### 2.2 Table → policy → mechanism (live `pg_policies`)

| Table                                                       | Read                                           | Write                                              | Mechanism                                                               |
| ----------------------------------------------------------- | ---------------------------------------------- | -------------------------------------------------- | ----------------------------------------------------------------------- |
| employees                                                   | `can_view_employee(id)`                        | `can_manage_employee` / `can_manage_team`          | scoped helpers; `base_salary` column grant revoked from `authenticated` |
| attendance_entries                                          | `can_view_employee`                            | `can_edit_attendance(employee_id, date)`           | includes payroll-period lock                                            |
| leave_requests                                              | `can_view_employee`                            | INSERT owner only; UPDATE/DELETE denied to clients | server functions do all transitions                                     |
| leave_request_events                                        | `can_view_request`                             | denied                                             | append-only via server                                                  |
| attendance_codes                                            | all authenticated                              | `has_role('hr_admin')`                             | policy `codes managed by hr admin` (migration 0016)                     |
| approval_chains / _stages                                   | all authenticated                              | `has_role('hr_admin')`                             | open read is intentional (route display)                                |
| teams                                                       | all authenticated                              | hr_admin; UPDATE also `can_manage_team`            |                                                                         |
| manager_teams                                               | all authenticated                              | hr_admin                                           |                                                                         |
| user_roles                                                  | `user_id = auth.uid() OR has_role('hr_admin')` | hr_admin                                           | policy `roles readable by self or hr_admin` (migration 0016)            |
| payroll_runs, payslips, salary_rules, payroll_run_overrides | hr_admin (payslips also owner-when-published)  | hr_admin                                           | plus immutability triggers                                              |
| company_holidays                                            | all authenticated                              | hr_admin                                           |                                                                         |
| leave_balances                                              | hr_admin or owner                              | hr_admin                                           |                                                                         |
| notifications                                               | own rows                                       | own rows (read flag)                               |                                                                         |
| cron_job_runs, notification_emails_sent, bulk_upload_*      | hr_admin / uploader                            | denied to clients                                  | written by server functions only                                        |

Duplicate legacy SELECT policies on `company_holidays`, `cron_job_runs`, and `leave_balances` were removed in migration 0016.

---

## 3. Data Model Reference

Relationships are all `uuid` FKs; timestamps are `timestamptz`.

| Table                                      | Key columns                                                                                                                                                                                                                                                              | Written by                                                                                         |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| `employees`                                | user_id, name, email, team_id, join_date, exit_date, status(pending/active), active, base_salary, employee_code, phone_number, reporting_manager_id, skip_level_manager_id, hr_contact_id, pan, uan, esi_number, is_pf_eligible, pf_capped, is_esi_eligible, monthly_tds | `onboarding.server.ts`, `employee.functions.ts`, `bulk-salaries.functions.ts`, `handle_new_user()` |
| `teams`                                    | name, lead_employee_id                                                                                                                                                                                                                                                   | `employees.tsx`                                                                                    |
| `manager_teams`                            | manager_employee_id, team_id                                                                                                                                                                                                                                             | `employees.tsx`                                                                                    |
| `user_roles`                               | user_id, role(app_role)                                                                                                                                                                                                                                                  | `onboarding.server.ts`, `handle_new_user()`                                                        |
| `attendance_codes`                         | short_code, label, color, requires_approval, archived, sort_order                                                                                                                                                                                                        | `codes.tsx`                                                                                        |
| `attendance_entries`                       | employee_id, date, code_id, note, approval_state(applied/approved), leave_request_id                                                                                                                                                                                     | `mark.tsx`, `report.tsx`, `approvals.functions.ts`, `chain-flow.server.ts`                         |
| `approval_chains`                          | code_id, team_id (null = org default)                                                                                                                                                                                                                                    | `chains.tsx`                                                                                       |
| `approval_chain_stages`                    | chain_id, stage_order, approver_role, timeout_days                                                                                                                                                                                                                       | `chains.tsx`                                                                                       |
| `leave_requests`                           | employee_id, code_id, date, chain_id, current_stage, status, visible_status, stage_entered_at                                                                                                                                                                            | `approvals.functions.ts`, `chain-flow.server.ts`                                                   |
| `leave_request_events`                     | request_id, stage_order, action, actor_employee_id, actor_role, comment                                                                                                                                                                                                  | same (append-only audit)                                                                           |
| `leave_balances`                           | employee_id, year, accrued_days, used_days, carried_forward_days                                                                                                                                                                                                         | `leave-balance.server.ts`                                                                          |
| `company_holidays`                         | date, name, is_optional, year                                                                                                                                                                                                                                            | `holidays.functions.ts`                                                                            |
| `salary_rules`                             | team_id (null = org), standard_days_per_period, cl_monthly_allowance, late_arrivals_per_lop, basic_percentage, pt_amount, pt_threshold_gross, max_cl_carry_forward                                                                                                       | `salary-rules.tsx`                                                                                 |
| `payroll_runs`                             | period_start/end, team_id, status(draft/finalized/published), rule_snapshot(jsonb), created_by, finalized_at, published_at                                                                                                                                               | `payroll.functions.ts`                                                                             |
| `payslips`                                 | run+employee, all day counts, base_salary, basic_wage, gross_pay, deduction_pf/esi/pt/tds/other, total_deductions, net_pay, pdf_url, pan/uan/esi_number                                                                                                                  | `payroll.functions.ts`                                                                             |
| `payroll_run_overrides`                    | payroll_run_id, kind(leave_request/missing_salary), leave_request_id, employee_id, overridden_by, note                                                                                                                                                                   | `payroll.functions.ts`                                                                             |
| `notifications`                            | user_id, type, related_entity_*, message, read_at                                                                                                                                                                                                                        | `notify.server.ts`, `notify_first_login()` trigger                                                 |
| `notification_emails_sent`                 | employee_id, template, subject, status, sent_by                                                                                                                                                                                                                          | `notify-email.functions.ts`                                                                        |
| `bulk_upload_batches` / `bulk_upload_rows` | batch metadata, raw_data jsonb, validation_status/errors, committed_employee_id                                                                                                                                                                                          | `bulk-onboarding.functions.ts`                                                                     |
| `cron_job_runs`                            | job_name, started_at, completed_at, status, items_processed, error_message                                                                                                                                                                                               | cron route + manual sweep                                                                          |
| `cron_secrets`                             | name, token                                                                                                                                                                                                                                                              | seeded by migration; no client access                                                              |

Schema-vs-screen mismatches:

- `cron_secrets` has no screen and no policies — correct by design (server-only).
- `cron_job_runs` is written and readable by HR, but has **no screen** surfacing it; the
  only way to see whether the nightly sweep ran is a database query.
- `leave_balances` is written by the accrual/rollover module and read by payroll, but has
  no admin screen for correcting a balance.
- `notification_emails_sent` is written but only surfaced inside the Notify dialog history.
- No table is orphaned in the other direction — every screen's data has a home.

---

## 4. Core Workflows

### 4.1 Attendance marking — Applied vs Approved

The employee opens `/mark` and picks a date and a short code. Past dates are refused for
employees (approvers may edit them); future dates are accepted only for codes that require
approval; a day already carrying an active leave request cannot be re-marked. If the code
does **not** require approval, the entry is written straight into `attendance_entries` with
`approval_state = 'approved'` and immediately shows its colour, and counts in the month
summary. If the code **does** require approval, no plain entry is written: a `leave_requests`
row is created and the attendance entry is stored with `approval_state = 'applied'`,
rendered in a neutral dashed cell. Only `approved` entries count toward monthly totals or
payroll. An approver editing the same day from `/report` goes through
`overrideAttendanceEntry`, which force-withdraws any attached request rather than orphaning it.

### 4.2 Leave request routing

On submission the app picks the approval chain for that code: a team-specific chain wins
over the org-wide chain (`team_id is null`). Stages are ordered; validation requires the
final stage to be `team_lead`, `manager` or `hr_admin`, and timeouts between 1 and 365 days.
The request then lands on the first _actionable_ stage. A stage is actionable when at least
one active, signed-in person holds that role for that employee's team; otherwise it is
skipped and a `skipped` event is written. `hr_admin` stages are never skipped — they are the
safety net. If every stage is skippable, the request is **not** auto-approved: an
`escalated_to_admin` event is logged and all HR/Admins are notified.

An approver acts from `/approvals`. `canActOnStage` decides authority server-side:
HR/Admin may act on any stage; a manager linked to the team may act on `manager` and
`team_lead` stages; a team lead may act only on the `team_lead` stage of their own team.
Approving advances to the next actionable stage (writing further `skipped` events) or, if
none remains, finalizes the request — `visible_status` becomes `approved` and the day turns
its colour. Rejection closes the request immediately. The employee may withdraw while
pending. Batch action is available for approvals only; rejections must be individual.

Timeouts are swept daily (and opportunistically when the Approvals screen loads). When a
stage's `timeout_days` has elapsed since `stage_entered_at`, the sweep claims the stage
atomically, writes an `auto_approved` event, notifies the approvers who missed it, and
advances or finalizes exactly as a human approval would. The loop repeats up to 20 times so
a chain of expired stages resolves in one pass.

Finalizing roles: Team Lead, Manager and HR/Admin all finalize — this remains the current
decision, and no validation blocks a team-lead-only chain.

### 4.3 Skip-level override

A person listed as another employee's `skip_level_manager_id` may act on that employee's
pending request at any stage, without being configured anywhere in the route. Approval by
override always finalizes immediately; rejection closes immediately. The event is written as
`skip_level_override` or `skip_level_override_rejected`, with the actor's real highest role
recorded. The bypassed team lead and reporting manager are notified
(`leave_override_executed`). The same relationship additively unlocks attendance editing for
those employees through `can_override` in RLS. Normal routing is untouched.

### 4.4 Onboarding and account bootstrap

The very first account to sign up becomes `hr_admin` automatically through the
`handle_new_user()` trigger, which also links or creates the matching employee row. From
that moment `signup_open()` returns false, the sign-up tab disappears, and the trigger
refuses any signup whose email has no `pending` employee row — self-registration is closed.

HR/Admin (or a manager, within their own teams and only for `employee`/`team_lead` roles)
creates accounts one at a time on `/onboard`: an employee row with `status = 'pending'` is
inserted, an auth invitation is sent, the role row is written, and the employee row is rolled
back if the invitation fails. Bulk onboarding uploads a spreadsheet, validates every row
against the live database (unique email and employee code, existing team, allowed role,
salary HR-only, reporting/skip-level/HR-contact resolved by email), shows a preview, and
commits only the valid rows — partial commits are recorded on the batch. First sign-in flips
`status` to `active`, records `first_login_at`, and notifies HR.

### 4.5 Payroll cycle

HR creates a run for a period (optionally one team). At creation the current `salary_rules`
are snapshotted into the run, so later rule edits never move a run's numbers. Blockers are
then listed: any leave still `applied` inside the period, and any scoped employee without a
base salary. Each blocker is either resolved normally (approve/reject the leave, set the
salary) or explicitly overridden with a note, recorded in `payroll_run_overrides`. Calculate
refuses to run while a blocker is outstanding; it then recomputes and replaces all payslips
for the run. HR may adjust individual deduction lines only while the run is `draft`.
Finalize locks the numbers. Publish renders a PDF per payslip into private storage, attaches
it, flips the run to `published`, and notifies each employee. Employees see the payslip in
`/my-payslips` only once published. Published runs and their payslips are immutable at the
database level via triggers.

### 4.6 Notification triggers

All in-app notifications are inserted synchronously at the moment the action happens:
`approval_waiting` (new request, next stage, escalation to HR), `request_stage`,
`request_approved`, `request_rejected`, `approval_escalated` (timeout),
`leave_override_executed` (to the bypassed lead and manager), `payslip_published`,
`payroll_ready` (raised when the last blocker on a draft run clears),
`account_first_login` (database trigger `notify_first_login`), and `announcement`.
`approval_waiting` and `payroll_ready` are additionally mirrored to a Zoho Cliq webhook when
`ZOHO_CLIQ_WEBHOOK_URL` is configured.

**Email dependency gap.** The only real outbound mail in the system is Supabase Auth's own
transactional invitation/confirmation mail. The "welcome" template is a send-log record of
that invitation, not a separate message; general announcements are in-app (and Cliq) only
and send no email at all, pending a verified sending domain (ADR 0007).

---

## 5. Business Rules & Formulas

As implemented in `src/lib/payroll.ts` and `src/lib/attendance.ts`:

```
markedDays   = Σ weight(approved codes)                 # HCL = 0.5, all others = 1
summary.payable = Σ weight of categories
                  {present, paid_holiday, week_off, on_duty, comp_leave}

scopedDays   = days from max(join_date, period_start)
                    to min(exit_date, period_end, today_IST)   # 0 if start > end
absentDays   = max(0, scopedDays − markedDays)          # unmarked past days = LOP
clAllowance  = leave-balance available ?? rule.cl_monthly_allowance
casualExcess = max(0, casual_leave_days − clAllowance)
lateLop      = floor(late_arrivals / rule.late_arrivals_per_lop)

lossOfPay    = absentDays + casualExcess + lateLop
payableDays  = max(0, summary.payable − lossOfPay)

perDay       = base_salary / rule.standard_days_per_period
gross        = perDay × payableDays
basicWage    = gross × rule.basic_percentage / 100

PF   = is_pf_eligible ? 12% × (pf_capped ? min(basicWage, 15000) : basicWage) : 0
ESI  = (is_esi_eligible && gross ≤ 21000) ? 0.75% × gross : 0
PT   = gross ≥ rule.pt_threshold_gross ? rule.pt_amount : 0
TDS  = employees.monthly_tds (flat, HR-maintained)
total deductions = PF + ESI + PT + TDS + other(manual)
netPay = gross − total deductions
```

Rule parameters — org default row (`team_id is null`), overridable per team; a team row
wins whole, field by field, over the org row:

| Parameter                | Default                     |
| ------------------------ | --------------------------- |
| standard_days_per_period | 30                          |
| cl_monthly_allowance     | 1 / month                   |
| late_arrivals_per_lop    | 4 late arrivals = 1 LOP day |
| basic_percentage         | 50                          |
| pt_amount                | 200                         |
| pt_threshold_gross       | 15000                       |
| max_cl_carry_forward     | 3 days                      |

Leave balance: `closing = carried_forward + accrued − used`; at year end
`carried_forward(next) = min(closing, max_cl_carry_forward)`, surplus lapses, accrued/used reset.

Mandatory company holidays inside the period that the employee has not marked are credited
automatically as `PH`; optional holidays are not.

Divergences from the ADRs:

- **PF and ESI rates and ceilings are hardcoded** (12% / ₹15,000, 0.75% / ₹21,000) while PT is
  parameterised. Within ADR 0001's stated scope, but not configurable.
- **TDS is not computed**, it is a flat per-employee figure. ADR 0001's wording ("compute
  statutory line items automatically") overstates what exists.
- **ADR 0014's past-date lockout** is enforced in `can_edit_attendance` and the Mark screen;
  the auto-LOP half is in the formula above. Both halves present.
- **ADR 0002's offboarding cleanup** is implemented in `employee.functions.ts` (exit date,
  deactivation, auto-withdraw/reject of outstanding requests, clearing entries after exit).

---

## 6. Architecture & Conventions

Stack: TanStack Start v1 (file routes under `src/routes`, `createServerFn` for all
privileged logic), React 19, Tailwind v4, Supabase Postgres + Auth + Storage.

Shared modules:

| Module                            | Responsibility                                                               |
| --------------------------------- | ---------------------------------------------------------------------------- |
| `src/lib/attendance.ts`           | code → category map, weights, `summarize()` — single source of day counts    |
| `src/lib/payroll.ts`              | pure formulas, rule snapshot/`ruleFor` resolution                            |
| `src/lib/payroll.functions.ts`    | run lifecycle, payslip persistence, PDF, download URLs                       |
| `src/lib/blockers.server.ts`      | `scopeEmployees`, `runBlockers` (`pending_leave`, `missing_salary`)          |
| `src/lib/approval.ts`             | chain validation, `resolveVisibleStatus`, event labels, cell styling         |
| `src/lib/chain-flow.server.ts`    | `findActionableStage`, `recordSkips`, `syncRequest`, `sweepApprovalTimeouts` |
| `src/lib/notify.server.ts`        | all notification inserts + Cliq mirror + `notifyRunsReady`                   |
| `src/lib/nav.ts`                  | nav items, `canReachPath`, multi-role union                                  |
| `src/lib/leave-balance.server.ts` | accrual, consumption, year-end rollover                                      |
| `src/lib/pdf.server.ts`           | dependency-free A4 payslip PDF writer                                        |

Security-definer functions: `has_role`, `is_admin`, `current_employee_id`,
`can_view_employee`, `can_view_request`, `can_manage_team`, `can_manage_employee`,
`can_edit_attendance` (2 arities), `can_override`, `is_team_lead_of`, `run_is_published`.
RLS strategy: every public table has RLS on; policies call the helpers rather than inlining
joins; `base_salary` is additionally protected by column-level grant revocation; client
UPDATE on `leave_requests` is denied outright so state transitions can only happen through
server functions.

Scheduled jobs: eleven `pg_cron` jobs — work-sessions-hourly, approval-timeouts-daily (`15 1 * * *` UTC),
offboarding-advance-daily, leave-accrual-monthly, leave-rollover-annual, alumni-expiry-daily,
retention-weekly, document-expiry-daily, probation-review-daily, fnf-overdue-daily and purge-stale-bulk-uploads. Each calls
its `/api/public/cron/...` address with a bearer token stored in `cron_secrets`. Runs are logged in
`cron_job_runs` (including no-ops). The System Health screen watches eleven jobs for being late or
failing (`SCHEDULED_JOBS` in `src/lib/cron-health.ts`: the ten above except the bulk-upload purge,
plus comp-off expiry); on failure the row records the error
and the work simply waits until the next run (ADR 0006).
There are no Supabase edge functions — all server logic is TanStack server functions.

Design system: implemented per `CONTEXT.md` — `StatusChip`, `Panel`/`StatRow`, dense data
tables, 4-step type scale, OKLCH dual-theme tokens with a System/Light/Dark toggle,
mobile-first employee screens and widescreen admin screens, drawer navigation below 768 px.

---

## 7. Glossary

Full domain glossary lives in `CONTEXT.md`. The terms most often confused:

- **Applied** — a leave request exists and the day is reserved, but nothing counts yet: the
  cell is neutral, the day is excluded from summaries, and payroll treats it as a blocker.
- **Approved** — a finalizing decision has been recorded; the day shows its colour and counts.
- **Route (chain)** — the ordered set of stages configured for a code (and optionally a team).
- **Stage** — one step in that route: a role plus an optional timeout.
- **Normal finalization** — the last actionable stage of the route approves.
- **Override** — a skip-level manager decides outside the route; always finalizes at once and
  is logged under its own action value.
- **Skipped** — a stage passed over because nobody could act on it; not an approval.
- **Escalated to HR/Admin** — every stage was skippable, so the request waits with HR.
- **Pending (account)** — invited, never signed in. **Active** — has signed in at least once.
  **Offboarded** — `active = false` with an `exit_date`.

---

## 8. Known Gaps & Open Decisions

| Topic                                                                      | Status                                                                                                                | Recorded in                       |
| -------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- | --------------------------------- |
| Statutory deductions (PF/ESI/PT/TDS)                                       | Resolved and implemented; rates hardcoded, TDS manual                                                                 | ADR 0001                          |
| Mid-period joiner / leaver pro-ration                                      | Resolved and implemented                                                                                              | ADR 0002                          |
| Historical data migration / cutover                                        | Resolved as "clean month cutover"; no import tooling built                                                            | ADR 0003                          |
| Central holiday calendar                                                   | Resolved and implemented (auto-credit of mandatory holidays)                                                          | ADR 0004                          |
| Admin recovery / zero-admin guardrail                                      | Resolved and implemented — DB trigger `trg_guard_last_hr_admin` (migration 0016) + UI disable/alert in employees.tsx  | ADR 0005, runbook, migration 0016 |
| Job monitoring / dead-man's snitch                                         | Resolved and implemented — `/system-health` screen displays cron log and manual run trigger; in-app alerts on failure | ADR 0006, `/system-health`        |
| Announcements without email                                                | Resolved for prototype: in-app + Cliq only                                                                            | ADR 0007                          |
| Notification channels / Zoho Cliq                                          | Implemented for two notification types                                                                                | ADR 0008                          |
| Operational timezone (Asia/Kolkata) + future marking                       | Resolved and implemented                                                                                              | ADR 0009                          |
| Leave accrual and year-end rollover                                        | Implemented in code + manual management UI in `/system-health`; **rollover has no scheduled trigger**                 | ADR 0010, `/system-health`        |
| Backups and payroll register export                                        | Resolved in UI (`.xlsx` register & attendance exports); automated DB backup cadence flagged for decision              | ADR 0011                          |
| Account security hygiene / session policy                                  | Resolved and wired in `AppShell.tsx` (30m privileged idle timeout listener)                                           | ADR 0012, `AppShell.tsx`          |
| Post-publish immutability                                                  | Resolved and implemented via DB triggers                                                                              | ADR 0013                          |
| Past-attendance lockout + auto-LOP                                         | Resolved and implemented                                                                                              | ADR 0014                          |
| `attendance_codes` writable by managers                                    | **Resolved** — restricted to `has_role('hr_admin')` via migration 0016                                                | ticket 12, migration 0016         |
| `user_roles` readable by managers via `is_admin()`                         | **Resolved** — restricted to `auth.uid() OR has_role('hr_admin')` via migration 0016                                  | tickets 01, 02, migration 0016    |
| Production role spot-check; no elevated test accounts                      | Open                                                                                                                  | tickets 10, 11                    |
| Legacy published run with blank statutory fields and a zero-salary payslip | Open decision — DB triggers guard immutability; adjustment/arrears in next open run recommended                       | flow review, ADR 0013             |
| Team-lead report editing: UI read-only, DB writable                        | **Resolved** — UI permission aligned in `canEditReport`, server scoping verified for team leads                       | this document, `nav.ts`           |

---

## 9. Testing / Verification Status

From the 11-flow end-to-end review (plan file above), after the remediation batches A–G
were applied:

| Flow                              | Then         | Now                                                                                      |
| --------------------------------- | ------------ | ---------------------------------------------------------------------------------------- |
| 1 New employee lifecycle          | inconsistent | addressed — profile screen added, status read from the record                            |
| 2 Bulk onboarding                 | inconsistent | partly addressed — send log now truthful; announcements still email-less by design       |
| 3 Standard leave approval         | broken       | fixed — collision guards on both write paths; bad day repaired                           |
| 4 Stage with no approver          | inconsistent | fixed — skips no longer approve; escalates to HR/Admin                                   |
| 5 Escalation / timeout            | inconsistent | fixed in code — runs are logged; **a successful live nightly run still needs observing** |
| 6 Skip-level override             | clean        | clean — actor role now recorded correctly                                                |
| 7 Rejected / withdrawn            | clean        | clean                                                                                    |
| 8 Payroll cycle                   | inconsistent | fixed — missing salary is a blocker; legacy published run unchanged                      |
| 9 Role day-to-day and direct URLs | inconsistent | addressed — menu entries added; direct-URL blocking verified                             |
| 10 Multi-role person              | inconsistent | fixed — menus are a true union                                                           |
| 11 Mid-flight rule/code changes   | clean        | clean                                                                                    |

Not yet walked: leave-balance accrual and year-end rollover end to end; offboarding
followed by a payroll run containing the leaver; bulk upload at realistic volume;
Zoho Cliq delivery; PDF rendering across long names and legacy pre-statutory payslips.

---

## 10. Decision History

Chronological, reconstructed from ADRs, wayfinder tickets and the code itself.

1. Attendance is self-service and same-day only; approvers own past dates (ADR 0009, 0014).
2. Codes are data, not enum — `requires_approval` drives whether a day is a request.
3. Approval routes are per code and optionally per team, with an org-wide fallback.
4. Team Lead is retained as a valid finalizer; no validation blocks a team-lead-only route.
5. `hr_admin` stages are never skipped — the route always has a floor.
6. First account bootstraps to `hr_admin`; self-signup closes permanently thereafter.
7. Salary is HR-only; `base_salary` revoked at column level; team-lead bulk salary upload
   revoked after review (ticket 13).
8. Payroll freezes its rules at run creation; published runs are immutable in the database
   (ADR 0013).
9. Statutory deductions modelled as explicit payslip columns rather than JSON or a full
   component salary structure (ADR 0001).
10. Leavers are paid through the ordinary monthly run, bounded by `exit_date`, rather than a
    separate settlement engine (ADR 0002).
11. Holidays centralised and auto-credited (ADR 0004); optional holidays stay manual.
12. Announcements stay in-app for the prototype; Zoho Cliq covers urgent approver pings
    (ADR 0007, 0008).
13. Skip-level manager given an out-of-band override capability, additive to RLS, logged
    under distinct action values, notifying the bypassed lead and manager (tickets 05, 09, 14).
14. Client route guards added as ergonomics only; the database remains the security boundary
    (ticket 15).
15. A skipped stage no longer counts as an approval; an all-skipped route escalates to
    HR/Admin instead of self-approving (end-to-end review, batch C).
16. A missing base salary is a payroll blocker rather than a silent zero (batch B).
17. Navigation is the union of all held roles, not the highest role alone (batch E).
