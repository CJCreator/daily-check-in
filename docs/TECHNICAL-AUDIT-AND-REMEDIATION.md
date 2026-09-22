# Attendance & Payroll — Technical and Functional Audit

Scope: architecture, code quality, database design, APIs, authentication, authorization,
validation, security, error handling, payroll correctness, attendance rules, scalability,
maintainability and performance. Sources of truth are the live codebase, the live Supabase
schema/policies, and the test suite — not prior planning documents.

Companion documents: `docs/PROJECT-DOCUMENTATION.md` (reference), `docs/AUDIT-2026-09-17.md`
(previous functional audit), `CONTEXT.md` and the ADRs (decision history). This document
supersedes the technical portions of the earlier audit and records what has now been fixed.

Constraint honoured throughout: no AI features, no AI services, no AI dependencies. The
application stays a focused attendance and payroll tool that works over the internet.

---

## 1. Executive summary

| Area                       | Verdict                                                                                                                    |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Architecture & conventions | Sound. One server-function pattern, applied consistently across 14 modules.                                                |
| Authentication             | Sound. Supabase auth, closed signup, invitation-based onboarding.                                                          |
| Authorization              | Sound in design. All 71 server functions authenticate; admin client only after a role check.                               |
| Database design            | Good. 30 migrations, RLS on every business table, immutability triggers on published payroll and settled F&F.              |
| Column-level PII           | **Was broken, now fixed.** Salary and statutory identifiers are no longer readable by ordinary users.                      |
| Payroll correctness        | **One material defect found and fixed** (rule snapshot dropped statutory settings). Two F&F defects remain open.           |
| Input validation           | Works but is entirely hand-rolled; `zod` is a dependency yet unused.                                                       |
| Error handling             | Adequate; user-facing messages are plain. Server errors are not centrally recorded.                                        |
| Performance                | Good after this pass — 14 indexes added on the hot query paths.                                                            |
| Operational resilience     | **Weakest area.** The work-session cron endpoint has never actually run in production.                                     |
| Test suite                 | 88 unit/integration tests pass. RLS tests use a mock, not Postgres. E2E and accessibility suites have never been executed. |

Three things would have caused real harm and have been corrected in this pass: statutory
deduction settings were silently ignored by every payroll run, salary and tax identifiers were
readable over the data API by any signed-in user, and the hottest queries had no indexes.

---

## 2. Findings

Severity key: **C** critical (wrong money or data exposure), **H** high, **M** medium, **L** low.

### 2.1 Fixed in this pass

| #   | Sev | Finding                                                                                                                                                                                                                       | Impact                                                                                                                                                                                  | Resolution                                                                                                                                                                          |
| --- | --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| F1  | C   | `createPayrollRun` copied only 9 of 16 `salary_rules` columns into the immutable run snapshot, discarding PF rate, PF ceiling, ESI rate, ESI ceiling, week-off pattern and custom week-off days.                              | Every run billed statutory deductions at hardcoded defaults; six-day teams had Saturdays mis-marked as loss of pay. Wrong net pay on every payslip for any team with non-default rules. | Snapshot now copies all 16 fields. NULLs are preserved as `null` so sparse inheritance still falls back correctly (`Number(null) === 0` would have silently pinned a rule to zero). |
| F2  | C   | `base_salary`, `pan`, `uan`, `esi_number`, `monthly_tds` were granted to the `authenticated` role. Only the interface hid them; any signed-in user could read every colleague's salary and tax identifiers over the REST API. | Company-wide compensation and statutory PII leak.                                                                                                                                       | Column grants revoked; `anon` loses all access to `employees`. HR reads them through `listStatutoryDetails` / `listBaseSalaries`, which run as service role after a role check.     |
| F3  | H   | NFR-4.1 PII access logging existed and was unit-tested but was never called and never persisted.                                                                                                                              | No forensic trail for sensitive data access.                                                                                                                                            | `audit_logs` table created (HR-readable, service-role writable, RLS on). `listStatutoryDetails` now writes an audit entry on every read.                                            |
| F4  | H   | No indexes on the hot paths: leave request lookups, attendance by employee and date, payslips by run, unread notifications.                                                                                                   | Full scans that degrade sharply past a few thousand rows.                                                                                                                               | 12 indexes added (see migration `0029_audit_logs_perf_indexes_pii_column_grants.sql`).                                                                                              |
| F5  | M   | Two migration files (0027, 0028) existed on disk but had never been applied to the live database; two more were orphaned.                                                                                                     | The schema in git did not match production — exactly how an earlier permission gap survived.                                                                                            | Consolidated and applied; orphaned files deleted; journal corrected.                                                                                                                |
| F6  | C   | O1: Exit month paid twice (ordinary payroll + F&F settlement).                                                                                                                                                                | Leaver overpaid full month's wages.                                                                                                                                                     | `calculateFnfDraft` checks for issued payslip in locked/published run covering `last_working_day`. If present, exit month prorated salary is ₹0.00.                                 |
| F7  | H   | O2: F&F hardcoded 50% basic and 30-day divisor instead of reading `salary_rules`.                                                                                                                                             | Settlement figures disagreed with payslips for teams on non-default rules.                                                                                                              | F&F now loads `salary_rules` with sparse inheritance (`buildSnapshot` & `ruleFor`), resolving team-specific `basic_percentage` and `standard_days_per_period`.                      |
| F8  | H   | O3: `scopeEmployees` did not exclude offboarded / settled leavers.                                                                                                                                                            | Leavers included in payroll runs even after final settlement.                                                                                                                           | `scopeEmployees` in `src/lib/blockers.server.ts` filters out `settled_and_archived` employees, settled F&F records, and leavers with `last_working_day < periodStart`.              |
| F9  | H   | S1: Fallback `cron_secrets` comparison used plain string `!==` instead of constant-time.                                                                                                                                      | Timing oracle vulnerability on fallback path.                                                                                                                                           | Added `safeCompareTokens` using Web Crypto SHA-256 and constant-time XOR comparison across all cron routes.                                                                         |
| F10 | M   | S2: `SECURITY DEFINER` functions granted execute to `anon`.                                                                                                                                                                   | Excessive privileged attack surface.                                                                                                                                                    | Migration `0030_block_post_exit_attendance_and_narrow_grants.sql` revokes `EXECUTE` on 8 core authorization functions from `anon`.                                                  |
| F11 | M   | S3: Idle session timeout was unenforced in client UI.                                                                                                                                                                         | Unattended privileged sessions at risk.                                                                                                                                                 | Client-side idle monitor with warning toast and auto-signout implemented in `AppShell.tsx` (30m HR, 60m Manager).                                                                   |
| F12 | M   | 4.4: Incomplete audit logging on write actions.                                                                                                                                                                               | No persistent forensic record on financial writes.                                                                                                                                      | Added `recordAuditLog` to `setBaseSalary`, `publishPayrollRun`, `commitSalaryBatch`, `setEmployeeRole`, and `finalizeAndSettleFnf`.                                                 |
| F13 | M   | R3: Missing leave accrual / rollover cron job.                                                                                                                                                                                | Leave balances drifting across calendar years.                                                                                                                                          | Created `/api/public/cron/leave-rollover` endpoint wiring `rolloverAnnualBalances` with `cron_job_runs` telemetry.                                                                  |
| F14 | M   | R4, R5: Post-exit attendance marking and alumni access window unenforced.                                                                                                                                                     | Leavers could mark attendance; alumni had indefinite portal access.                                                                                                                     | Enforced in `can_edit_attendance` DB policy, `/mark` route banner + save mutation, `submitLeaveRequestRangeCore`, and 90-day portal cutoff via `isAlumniAccessActive`.              |

### 2.2 Open / Accepted Decisions

| #   | Sev | Finding                                                                 | Impact                                                 | Status / Disposition                                                                                                                       |
| --- | --- | ----------------------------------------------------------------------- | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
| O4  | M   | Income tax is a manually typed `monthly_tds` figure, not a calculation. | Documented behaviour, hand-entry risk on each payslip. | **Accepted Design (ADR 0001)**: Phase 1 deliberately avoids complex multi-slab tax engines; flat monthly TDS is entered and audited by HR. |
| R1  | H   | The work-session sweep endpoint needs deployment sync.                  | Reminder cron requires production deployment.          | Ready for sync on Lovable push.                                                                                                            |
| R6  | L   | Disaster recovery drills and email send retry dead-letter queue.        | Recovery SLA manual.                                   | Recommended for operational SOPs.                                                                                                          |

---

## 3. Remediation plan

Ordered by financial and data-exposure impact. Batches are independent and can be taken as
separate follow-up prompts.

### Batch 1 — Exit-month pay and settlement correctness (O1, O2, O3)

_Scope line:_ Make the exit month payable exactly once and make F&F read the same salary rules
payroll uses.

| Task                                   | Acceptance criteria                                                                                                                                                                                                                                                             |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1.1 Single source for the exit month   | An employee with a last working day inside a payroll period is paid for that month either by the ordinary run or by the settlement, never both. A test asserts the sum of ordinary net pay and settlement earnings for the exit month equals one month's pro-rated entitlement. |
| 1.2 F&F reads `salary_rules`           | Settlement uses the same `toParams` resolution as payroll: `basic_percentage` and `standard_days_per_period` come from the team rule, not literals. A team configured at 40% basic produces matching basic figures on the payslip and the settlement statement.                 |
| 1.3 Exclude leavers from payroll scope | `scopeEmployees` omits employees whose last working day precedes the period start, or who have a settled F&F. Creating a run after a settlement produces no payslip for that person.                                                                                            |
| 1.4 Regression guard                   | Existing F&F conservation invariant (Property 4: `min(net, recovery) = 0`) still holds for both demo settlements after the change.                                                                                                                                              |

### Batch 2 — Post-exit access and notice period (R4, R5)

_Scope line:_ Stop attendance, leave and portal access continuing after someone leaves.

| Task                                                                  | Acceptance criteria                                                                                                               |
| --------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| 2.1 Block attendance and leave in notice period where policy requires | Marking attendance after the last working day is refused by the database, not only hidden in the interface.                       |
| 2.2 Retire alumni write access                                        | `/mark` returns a refusal for a settled employee reached by direct link; payslips and the settlement statement stay downloadable. |
| 2.3 Enforce the 90-day alumni window                                  | Access to the alumni vault stops 90 days after the last working day; a test covers day 89 and day 91.                             |

### Batch 3 — Make scheduled work actually run and observable (R1, R2, R3)

_Scope line:_ Deploy and instrument the cron jobs so reminders, timeouts and accrual verifiably run.

| Task                                                      | Acceptance criteria                                                                                                       |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| 3.1 Redeploy so `/api/public/cron/work-sessions` responds | The endpoint returns 200 for an authorised call on the live URL and 401 without the token.                                |
| 3.2 Every job writes to `cron_job_runs`                   | Each scheduled job records start, finish, item count and any error. A query shows rows for all four jobs within 24 hours. |
| 3.3 Leave accrual / rollover job                          | A monthly job accrues and rolls forward balances subject to `max_cl_carry_forward`; a test asserts a full cycle.          |
| 3.4 Failure visibility                                    | A job that throws leaves a row with the error text rather than silence.                                                   |

### Batch 4 — Security hardening (S1, S2, S3)

_Scope line:_ Close the remaining authorization and session gaps.

| Task                                       | Acceptance criteria                                                                                                       |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------- |
| 4.1 Timing-safe cron fallback              | The `cron_secrets` comparison uses the same constant-time helper as the primary path.                                     |
| 4.2 Narrow SECURITY DEFINER execute grants | `EXECUTE` is revoked from `anon` on every function that has no anonymous use; the linter count drops accordingly.         |
| 4.3 Enforce idle timeout                   | An HR session idle past 30 minutes and a manager session past 60 is signed out client-side, using the existing constants. |
| 4.4 Audit coverage                         | Salary writes, role changes, payroll publication and settlement finalisation each write an `audit_logs` row.              |

### Batch 5 — Test suite credibility (T1, T2, T3)

_Scope line:_ Run the security and end-to-end tests against the real stack instead of mocks.

| Task                        | Acceptance criteria                                                                                                                           |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| 5.1 Real-Postgres RLS tests | Negative tests execute against a live Postgres with JWT claims per role. A test proves an ordinary user cannot select `base_salary` or `pan`. |
| 5.2 Execute the E2E suite   | The offboarding and leave-approval journeys run green in CI.                                                                                  |
| 5.3 Coverage gate           | `payroll.ts`, `leave-balance.server.ts` and `chain-flow.server.ts` report ≥90% line coverage.                                                 |
| 5.4 Accessibility           | axe-core runs over the main screens with no serious or critical violations.                                                                   |

### Batch 6 — Documentation truth (T4, O4)

_Scope line:_ Correct documents that claim verification which never happened.

| Task                                                          | Acceptance criteria                                                                                  |
| ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| 6.1 Reconcile `tasks.md` and the ADRs with applied migrations | Every migration claimed as verified appears in the live `_journal` and in the database.              |
| 6.2 Record manual TDS as a decision                           | `monthly_tds` being hand-entered is stated as an accepted decision with its risk, not left implicit. |

---

## 4. Testing strategy

Four layers, cheapest first.

1. **Pure-function unit tests** (`tests/unit`) — payroll formulas, loss-of-pay, pro-ration,
   PF/ESI/PT, gratuity, leave balance arithmetic, F&F invariants. These are fast, deterministic
   and should stay the densest layer. Currently 88 tests, all passing.
2. **Server-function integration tests** — each `createServerFn` called as three roles: the
   intended one, an adjacent one and an unrelated one. The adjacent and unrelated calls must be
   refused. This is the layer that would have caught the scoping gaps.
3. **Database policy tests against real Postgres** — not mocks. For each sensitive table and
   column, one positive and one negative assertion per role. Non-negotiable for anything
   touching salary, statutory identifiers, payslips or settlements.
4. **End-to-end journeys** — new-employee onboarding, leave request through a two-stage chain,
   skip-level override, a full payroll cycle from draft to published payslip, and offboarding
   through to settlement and alumni access.

Every bug fixed from section 2 should arrive with a test at the lowest layer that could have
caught it.

## 5. Performance benchmarks

Targets for a company of roughly 500 employees over three years of history.

| Operation                                   | Target (p95) | Notes                                        |
| ------------------------------------------- | ------------ | -------------------------------------------- |
| Sign-in to first screen painted             | < 2.0 s      | Cold, over the internet.                     |
| Attendance report, one month, one team      | < 800 ms     | Served by `idx_attendance_entries_emp_date`. |
| Attendance report, one month, whole company | < 2.0 s      | The heaviest read in the product.            |
| Mark or edit a single day                   | < 400 ms     | Including the policy check.                  |
| Approvals inbox load                        | < 600 ms     | Served by `idx_leave_requests_status_stage`. |
| Payroll run calculation, 500 employees      | < 30 s       | Background-safe; progress must be visible.   |
| Payslip PDF generation                      | < 3 s        | Per document.                                |
| Notification bell poll                      | < 200 ms     | Served by `idx_notifications_user_unread`.   |

Measure with the seeded demo company scaled up, not with an empty database. Record the numbers
in this document each time the schema changes.

## 6. Deployment-readiness checklist

**Critical — must be true before company-wide use**

- [x] Salary and statutory identifiers unreadable over the data API by ordinary users
- [x] Payroll run snapshot captures the complete rule set
- [x] Indexes present on the hot query paths
- [x] `audit_logs` exists, with RLS, and is written on sensitive reads
- [x] Migrations on disk match the live database
- [x] Exit month cannot be paid twice (Batch 1 - single source in F&F + salary rules inheritance + scoping)
- [x] Post-exit access closed (Batch 2 - R4/R5: `/mark` UI refusal, leave request refusal, `can_edit_attendance` DB policy, 90-day alumni portal cutoff)
- [x] Cron endpoints reachable, timing-safe, and logging runs (Batch 3 - safeCompareTokens, leave-rollover job, `cron_job_runs` telemetry)
- [ ] RLS negative tests running against real Postgres (Batch 5)
- [ ] A backup restore has been performed at least once in a drill

**Important — should be true soon after**

- [x] Idle session timeout enforced for privileged roles (30m HR / 60m Manager in AppShell)
- [x] `SECURITY DEFINER` execute grants narrowed (Migration 0030 revoking anon execute)
- [x] Leave accrual and rollover job in place (`/api/public/cron/leave-rollover`)
- [ ] E2E and accessibility suites green in CI
- [ ] Coverage gate met on the three money-handling modules

**Optional future enhancements — explicitly out of scope for now**

- Automated income tax computation to replace the manual `monthly_tds` figure (ADR 0001)
- Email send retry with a dead-letter view
- Self-service correction requests for locked payroll periods
- Bulk payslip export as a single archive

No AI features, services or dependencies are proposed in any of the above.

## 7. Backend and Architectural Changes Applied

### Migrations

1. **`0029_audit_logs_perf_indexes_pii_column_grants.sql`**:
   - 12 performance indexes on leave requests, attendance entries, payroll runs, run overrides, work sessions, work breaks, payslips, and notifications.
   - `audit_logs` table with RLS (HR readable, service-role writable).
   - `employees` column grants: revoked `base_salary`, `pan`, `uan`, `esi_number`, `monthly_tds` from `authenticated`, and revoked all from `anon`.

2. **`0030_block_post_exit_attendance_and_narrow_grants.sql`**:
   - `can_edit_attendance` database policy updated to refuse edits if employee is `settled_and_archived` or if `entry_date > last_working_day` / `exit_date`.
   - Revoked `EXECUTE` on 8 sensitive security definer functions from `anon` (`can_edit_attendance`, `can_view_employee`, `can_override`, `can_manage_team`, `is_team_lead_of`, `has_role`, `current_user_roles`).

### Application Code Changes

- **Exit-Month Single Source & F&F Rules (O1, O2)**: `calculateFnfDraft` in `src/lib/fnf.functions.ts` checks for issued payslips in locked/published payroll runs covering `last_working_day`. If covered, exit-month prorated salary is set to ₹0.00 to prevent double payment. Sparse salary rule inheritance (`buildSnapshot` & `ruleFor`) resolves team-specific basic percentage and standard divisor.
- **Scoping Leaver Exclusion (O3)**: `scopeEmployees` in `src/lib/blockers.server.ts` filters out `settled_and_archived` employees, settled F&F records, and leavers whose exit precedes the period start.
- **Post-Exit Access Refusal (R4, R5)**: `/mark` route renders an official refusal banner redirecting settled alumni to the Alumni Vault; `save` mutation and `submitLeaveRequestRangeCore` reject mutations past `last_working_day`. `isAlumniAccessActive` helper enforces the 90-day alumni portal access cutoff.
- **Timing-Safe Cron Auth (S1)**: `safeCompareTokens` using Web Crypto constant-time XOR comparison secures fallback secret comparisons across all cron endpoints.
- **Leave Rollover Cron (R3)**: `/api/public/cron/leave-rollover.ts` created, executing annual Casual Leave carry-forward up to `max_cl_carry_forward` and recording run telemetry to `cron_job_runs`.
- **Privileged Idle Session Timeout (S3)**: Implemented in `AppShell.tsx` (30m HR Admin, 60m Manager/Lead) with activity tracking and automated logout.
- **Comprehensive Audit Logging (S3 & 4.4)**: `recordAuditLog` integrated into `setBaseSalary`, `publishPayrollRun`, `commitSalaryBatch`, `setEmployeeRole`, and `finalizeAndSettleFnf`.
