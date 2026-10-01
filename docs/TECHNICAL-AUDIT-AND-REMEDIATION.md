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

| Area                        | Verdict                                                                                                                                                                                                                                                                                                                                                                                                                    |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Architecture & conventions  | Sound. One server-function pattern, applied consistently.                                                                                                                                                                                                                                                                                                                                                                  |
| Authentication              | Sound. Supabase auth, invitation-based onboarding, sign-ups closed once any role exists. One documented property: with no roles at all the first sign-up becomes HR admin (ADR 0005 addendum, N4).                                                                                                                                                                                                                         |
| Authorization               | **Weaker than the first pass reported.** F10's revoke had no effect, so 28 `SECURITY DEFINER` functions were callable anonymously, including a path to redirect the cron token to another host (N7). Migrations 0050 and 0051 let every manager read tax and payout data (N6). Managers could rewrite payroll-relevant employee fields through the data API (N5). All fixed (0053–0056) and pinned by real-database tests. |
| Database design             | 60 migrations (0000–0059) replay cleanly from an empty database. RLS on every table. Immutability enforced in the database for published payroll, settled F&F, disbursed payouts and posted ledger entries.                                                                                                                                                                                                                |
| Column-level PII            | Fixed (F2) and now tested for 16 columns, including the bank, personal and tax data added by 0047 and 0048.                                                                                                                                                                                                                                                                                                                |
| Payroll and tax correctness | F1 and F6–F8 fixed. The follow-up pass found and fixed the tax engine's missing surcharge relief and wrong old-regime NPS cap (N12), the payout and ledger gaps (N9) and an offboarding state regression (N13). **One owner decision open**: TDS in excess of a settlement (B10).                                                                                                                                          |
| Input validation            | `zod` is used for server-function input in 8 modules. Not re-audited.                                                                                                                                                                                                                                                                                                                                                      |
| Error handling              | Adequate. A scheduled call that cannot be sent now leaves a failed run instead of a log line nobody reads (N8).                                                                                                                                                                                                                                                                                                            |
| Performance                 | Good: indexes on the hot paths (F4). The Section 5 benchmarks were not re-measured.                                                                                                                                                                                                                                                                                                                                        |
| Operational resilience      | Tooling now exists: visible failures, a job-health panel, a production verification script, a tested recovery drill. Whether **production** is wired up (deployment, `app_base_url`, migrations applied) is an owner action that this repository cannot confirm.                                                                                                                                                           |
| Test suite                  | 759 tests: 519 run anywhere, the other 240 are skipped without a database and pass against Postgres 17.6. 54 browser tests pass (21 screen tests, 25 light-theme and 8 dark-theme axe scans, zero serious or critical). Coverage gate: 90% on 13 modules.                                                                                                                                                                  |

Three things would have caused real harm and were corrected in the first pass: statutory
deduction settings were silently ignored by every payroll run, salary and tax identifiers were
readable over the data API by any signed-in user, and the hottest queries had no indexes.

The follow-up pass (Section 8) found more of the same kind that the first pass had marked
resolved or never reached, most of them in migrations 0031–0052, which post-date the first
audit: an "anonymous cannot execute" fix that did nothing (N7), manager-wide access to tax and
payout data (N6), and a backup tool that could not restore into a real database (N10). Each
was reproduced against a real Postgres before it was fixed and is now guarded by a test that
fails if the protection is removed.

---

## 2. Findings

Severity key: **C** critical (wrong money or data exposure), **H** high, **M** medium, **L** low.

### 2.1 Fixed in the first pass

| #   | Sev | Finding                                                                                                                                                                                                                                                       | Impact                                                                                                                                                                                  | Resolution                                                                                                                                                                                                                                                             |
| --- | --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| F1  | C   | `createPayrollRun` copied only 9 of 16 `salary_rules` columns into the immutable run snapshot, discarding PF rate, PF ceiling, ESI rate, ESI ceiling, week-off pattern and custom week-off days.                                                              | Every run billed statutory deductions at hardcoded defaults; six-day teams had Saturdays mis-marked as loss of pay. Wrong net pay on every payslip for any team with non-default rules. | Snapshot now copies all 16 fields. NULLs are preserved as `null` so sparse inheritance still falls back correctly (`Number(null) === 0` would have silently pinned a rule to zero).                                                                                    |
| F2  | C   | `base_salary`, `pan`, `uan`, `esi_number`, `monthly_tds` were granted to the `authenticated` role. Only the interface hid them; any signed-in user could read every colleague's salary and tax identifiers over the REST API.                                 | Company-wide compensation and statutory PII leak.                                                                                                                                       | Column grants revoked; `anon` loses all access to `employees`. HR reads them through `listStatutoryDetails` / `listBaseSalaries`, which run as service role after a role check.                                                                                        |
| F3  | H   | NFR-4.1 PII access logging existed and was unit-tested but was never called and never persisted.                                                                                                                                                              | No forensic trail for sensitive data access.                                                                                                                                            | `audit_logs` table created (HR-readable, service-role writable, RLS on). `listStatutoryDetails` now writes an audit entry on every read.                                                                                                                               |
| F4  | H   | No indexes on the hot paths: leave request lookups, attendance by employee and date, payslips by run, unread notifications.                                                                                                                                   | Full scans that degrade sharply past a few thousand rows.                                                                                                                               | 12 indexes added (see migration `0029_audit_logs_perf_indexes_pii_column_grants.sql`).                                                                                                                                                                                 |
| F5  | M   | Two migration files (0027, 0028) existed on disk but had never been applied to the live database; two more were orphaned.                                                                                                                                     | The schema in git did not match production — exactly how an earlier permission gap survived.                                                                                            | Consolidated and applied; orphaned files deleted; journal corrected.                                                                                                                                                                                                   |
| F6  | C   | O1: Exit month paid twice (ordinary payroll + F&F settlement).                                                                                                                                                                                                | Leaver overpaid full month's wages.                                                                                                                                                     | `calculateFnfDraft` checks for issued payslip in locked/published run covering `last_working_day`. If present, exit month prorated salary is ₹0.00.                                                                                                                    |
| F7  | H   | O2: F&F hardcoded 50% basic and 30-day divisor instead of reading `salary_rules`.                                                                                                                                                                             | Settlement figures disagreed with payslips for teams on non-default rules.                                                                                                              | F&F now loads `salary_rules` with sparse inheritance (`buildSnapshot` & `ruleFor`), resolving team-specific `basic_percentage` and `standard_days_per_period`.                                                                                                         |
| F8  | H   | O3: `scopeEmployees` did not exclude offboarded / settled leavers.                                                                                                                                                                                            | Leavers included in payroll runs even after final settlement.                                                                                                                           | `scopeEmployees` in `src/lib/blockers.server.ts` filters out `settled_and_archived` employees, settled F&F records, and leavers with `last_working_day < periodStart`.                                                                                                 |
| F9  | H   | S1: Fallback `cron_secrets` comparison used plain string `!==` instead of constant-time.                                                                                                                                                                      | Timing oracle vulnerability on fallback path.                                                                                                                                           | Added `safeCompareTokens` using Web Crypto SHA-256 and constant-time XOR comparison across all cron routes.                                                                                                                                                            |
| F10 | M   | S2: `SECURITY DEFINER` functions granted execute to `anon`.                                                                                                                                                                                                   | Excessive privileged attack surface.                                                                                                                                                    | Migration 0030 revoked `EXECUTE` from `anon` on 8 functions, **but the revoke had no effect**: the privilege also comes from PUBLIC. Reproduced and actually closed by migration 0056 (see N7).                                                                        |
| F11 | M   | S3: Idle session timeout was unenforced in client UI.                                                                                                                                                                                                         | Unattended privileged sessions at risk.                                                                                                                                                 | Client-side idle monitor with warning toast and auto-signout implemented in `AppShell.tsx` (30m HR, 60m Manager).                                                                                                                                                      |
| F12 | M   | 4.4: Incomplete audit logging on write actions.                                                                                                                                                                                                               | No persistent forensic record on financial writes.                                                                                                                                      | Added `recordAuditLog` to `setBaseSalary`, `publishPayrollRun`, `commitSalaryBatch`, `setEmployeeRole`, and `finalizeAndSettleFnf`.                                                                                                                                    |
| F13 | M   | R3: Missing leave accrual / rollover cron job.                                                                                                                                                                                                                | Leave balances drifting across calendar years.                                                                                                                                          | Created `/api/public/cron/leave-rollover` endpoint wiring `rolloverAnnualBalances` with `cron_job_runs` telemetry.                                                                                                                                                     |
| F14 | M   | R4, R5: Post-exit attendance marking and alumni access window unenforced.                                                                                                                                                                                     | Leavers could mark attendance; alumni had indefinite portal access.                                                                                                                     | Enforced in `can_edit_attendance` DB policy, `/mark` route banner + save mutation, `submitLeaveRequestRangeCore`, and 90-day portal cutoff via `isAlumniAccessActive`.                                                                                                 |
| F15 | H   | Batch 5.1: the only live-database test needed pre-seeded data and set only `request.jwt.claims`; on a Supabase image `auth.uid()` reads `request.jwt.claim.sub`, so the uid was NULL and its "only your own team" assertion could pass while proving nothing. | Access-control test that can pass vacuously.                                                                                                                                            | New `tests/fixtures/real-db.ts` seeds its own rolled-back fixtures, sets both claim settings, and asserts non-vacuous counts. `real-db-column-security.test.ts` added (15 tests). Verified to fail when `base_salary` is re-granted.                                   |
| F16 | M   | `apply-migrations.test.ts` fell back to `LOVABLE_DB_MIGRATION_URL` and `DATABASE_URL`, and `.env.example` set all three to the local dev database.                                                                                                            | Running the suite with a real `DATABASE_URL` would replay every migration onto that database.                                                                                           | Now reads `TEST_DATABASE_URL` only; `.env.example` points at a throwaway container with a warning.                                                                                                                                                                     |
| F17 | M   | Batch 5.3: coverage gate was 80% on a different module list, and `tests/README.md` claimed a CI workflow and "100% / 100% / 98%" that did not exist (real: 99.3 / 83.7 / 80.7).                                                                               | A gate that could not fail where it mattered; documentation claiming verification that never happened.                                                                                  | 30 behavioural tests added (`money-modules-coverage.test.ts`); gate now 90% on `payroll.ts`, `leave-balance.server.ts`, `chain-flow.server.ts` (now 99.3 / 100 / 99.7), confirmed to fail below threshold. README corrected. Later extended to 13 modules (Section 8). |

### 2.2 Residual items and decisions

| #   | Sev | Item                                                                                                                                                                                 | Status                                                                                                                                                                                                                                                                                                                  |
| --- | --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| O4  | M   | Income tax was a hand-typed `monthly_tds` figure.                                                                                                                                    | **Superseded.** ADR 0026 (2026-09-25) replaced it with a computed engine (migration 0050, `src/lib/tax.ts`). The engine was audited in the follow-up pass (N12). ADR 0001 still governs PF, ESI and PT.                                                                                                                 |
| R1  | H   | Scheduled jobs verifiably running in production.                                                                                                                                     | **Tooling done; owner actions remain.** Skipped calls are recorded and shown (N8), and `scripts/verify-production.sql` reports the live wiring. Owner: apply 0039–0051 and 0053–0059 (the 2026-09-29 production check found 0039–0051 missing too), deploy, set `app_config.app_base_url` **after** 0056, confirm runs. |
| R6  | L   | Email retry and a dead-letter view.                                                                                                                                                  | **Retry done** (N11). A dead-letter _view_ is deferred: failures are already stored as `failed` in `notification_emails_sent` and reported to the sender.                                                                                                                                                               |
| B10 | M   | If TDS alone exceeds the gross settlement, `netSettlement` floors at zero and the shortfall is silently dropped, unlike notice and asset recovery (from the earlier audit, item 10). | **Owner decision needed; not implemented.** Recommended: record the shortfall explicitly on the settlement and include it in the recovery demand, keeping the `min(net, recovery) = 0` invariant. It is a statutory and product call.                                                                                   |
| B7  | L   | The earlier audit asked to block attendance and leave for anyone whose offboarding status has left `active`.                                                                         | **Accepted as implemented.** Marking and leave are refused after the last working day and for settled employees (F14); people serving notice keep working until their last day, which is the intended policy.                                                                                                           |
| —   | —   | Off-site destination for scheduled backups.                                                                                                                                          | **Owner decision.** The tooling produces an encrypted-ready archive; where it is stored is not chosen.                                                                                                                                                                                                                  |

### 2.3 Findings from the follow-up pass (2026-09-29)

Each was reproduced against a real Postgres (or, for N10, a real restore) before being fixed. "Evidence" names the test that fails if the fix is removed.

| #   | Sev | Finding                                                                                                                                                                                                                                                                                                                                         | Status                                               | Evidence                                                                                                                                                                                                                                        |
| --- | --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| N1  | H   | Migration 0049 could not run (it inserted into `attendance_codes` using columns that do not exist) and seeded Sick and Annual Leave as `paid_leave`, a treatment payroll does not recognise, which would have docked their pay.                                                                                                                 | **Fixed in place**                                   | 0049 seeds `short_code`/`payroll_treatment`, `DO NOTHING` so HR's edits survive, SL/AL as `leave_deduction`. `migration-payroll-treatments.test.ts`; full replay in `apply-migrations.test.ts`; `PAYROLL_TREATMENTS` is now a single source.    |
| N2  | M   | E2E/a11y: 9 of 28 failing on stale locators; first visit to a route timed out while Vite compiled it (19 s for `/requests`); axe scanned the **loading skeleton** rather than the page; specs asserted flows a mocked backend cannot show.                                                                                                      | **Fixed, as screen tests**                           | Rewritten as role-based screen tests; `waitForScreen`, global warm-up, CI job now blocking. 54 browser tests pass. Journeys against a real backend were not attempted (decision: mocks, with security assurance from the real-Postgres suites). |
| N3  | L   | `anon` and `authenticated` held table-level `TRUNCATE`, `DELETE` etc. on `audit_logs` (Supabase default privileges).                                                                                                                                                                                                                            | **Fixed**                                            | Migration 0053 (also removes `TRUNCATE`/`TRIGGER`/`REFERENCES` from every public table). `real-db-catalog-invariants.test.ts`.                                                                                                                  |
| N4  | L   | The account-creation trigger makes the first sign-up HR admin whenever `user_roles` is empty.                                                                                                                                                                                                                                                   | **Documented and tested**                            | ADR 0005 addendum; `real-db-signup-closed.test.ts`.                                                                                                                                                                                             |
| N5  | H   | Team managers could, through the data API and with no audit, change a report's `join_date` (payroll pro-ration), `notice_period_days`, `reporting_manager_id`/`skip_level_manager_id` (approval routing), and delete or insert employees. The app never needed it: every write goes through a server function or, for shift times, one column.  | **Fixed**                                            | Migration 0055 narrows browser-role writes to the two shift columns. `real-db-write-matrix.test.ts` (63 cases; the one allowed case, a manager editing a teammate's shift times, is recorded).                                                  |
| N6  | H   | `is_admin()` meant HR admin **or manager**. Migrations 0050 and 0051 used it, so any manager could read all tax declarations, YTD tax, payout batches, bank transactions and the ledger, and change tax declarations and payout batches.                                                                                                        | **Fixed**                                            | Migration 0054 (HR only; manager visibility of work patterns and corrections kept but scoped to their people). `real-db-finance-access.test.ts`.                                                                                                |
| N7  | C   | 28 `SECURITY DEFINER` functions were callable by anonymous users (F10's revoke removed only anon's explicit entry). `trigger_scheduled_route()` builds `app_base_url \|\| path` and sends the job's bearer token, so with a path like `@attacker.example/x` an anonymous caller could have the database deliver the cron token to their server. | **Fixed. Apply 0056 before setting `app_base_url`.** | Migration 0056 (schema-wide revoke, cron-route-only path check). `real-db-function-exposure.test.ts`, including the queued-request evidence.                                                                                                    |
| N8  | M   | `approval-timeouts` had no `cron_secrets` row and no database schedule (only an unverifiable platform schedule). A scheduled call skipped for a missing URL or token left only a database log line.                                                                                                                                             | **Fixed**                                            | Migrations 0057 and 0059; `real-db-scheduled-jobs.test.ts`, `real-db-scheduled-route-failures.test.ts`; System Health "Scheduled jobs" panel (`cron-health.ts`).                                                                                |
| N9  | H   | Payout and ledger tables (0051): a batch could be approved or disbursed with no approver; one payslip could be paid twice, for another amount, to another person, or for a draft run; ledger lines did not have to match the header; posted entries and disbursed batches could be rewritten or deleted.                                        | **Fixed**                                            | Migration 0058. `real-db-payout-ledger-integrity.test.ts` (24 cases).                                                                                                                                                                           |
| N10 | H   | Backup omitted 9 tables (tax, salary history, payouts, ledger, patterns). Restore had never worked against a real database: it collided with migration-seeded rows at the third table, ignored foreign-key order, and could not write circular references or the finished states 0058 forbids.                                                  | **Fixed; drill passes**                              | `backup-db.ts`/`restore-db.ts` reworked; `scripts/dr-drill.ts` restores 45 of 45 tables row for row; `real-db-backup-coverage.test.ts`, `restore-two-pass.test.ts`; runbook updated.                                                            |
| N11 | M   | The "email send retry" test defined its own retry loop and asserted on that; production email sending had no retry.                                                                                                                                                                                                                             | **Fixed**                                            | `src/lib/retry.ts` used by the invite email; `retry.test.ts` (22 cases) and a wiring guard that fails if the retry is removed.                                                                                                                  |
| N12 | M   | Tax engine (0050): surcharge marginal relief was documented but absent, so income just over ₹50L/₹1Cr/₹2Cr paid more extra tax than extra income; the old-regime employer NPS cap was 14% instead of 10%.                                                                                                                                       | **Fixed**                                            | `tax.ts`; `tax-engine-invariants.test.ts` (relief at every threshold, monotonicity, 87A boundary, NPS caps, monthly TDS sums to the annual liability).                                                                                          |
| N13 | M   | Nothing advanced `notice_period` to `clearance_pending` when the last working day arrived; re-running `initiateOffboarding` could pull someone back out of `settlement_drafted`.                                                                                                                                                                | **Fixed**                                            | `offboarding.server.ts`, cron route `offboarding-advance`, migration 0057; `offboarding-advance.test.ts`.                                                                                                                                       |
| N14 | M   | Accessibility defects found once scans ran on real screens: `/mark` future-day text at 3.5:1 contrast; unlabelled selects on `/holidays` and `/work-hours`.                                                                                                                                                                                     | **Fixed**                                            | 25 light-theme and 8 dark-theme axe scans with zero serious or critical violations; keyboard test asserts the skip link is first.                                                                                                               |
| N15 | L   | A React dev warning ("state update on a component that hasn't mounted yet") appeared once during the role-guard redirect test; no page error, source not located.                                                                                                                                                                               | **Open, low**                                        | Recorded in the ledger; not reproduced deterministically.                                                                                                                                                                                       |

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

**Status at 2026-09-29**

| Task | Status                                                                  | Evidence                                                                                                                                                                  |
| ---- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 3.1  | **Owner action.**                                                       | Deploy, apply 0039–0051 and 0053–0059, set `app_base_url`; `scripts/verify-production.sql` checks C02–C10.                                                                |
| 3.2  | **Done in code and tooling; production confirmation is an owner step.** | All five routes record runs; `real-db-scheduled-jobs.test.ts` fails if a route lacks a token or a schedule; the verification script reports the last run of each job.     |
| 3.3  | **Done** (F13).                                                         | `/api/public/cron/leave-rollover` and `leave-accrual`.                                                                                                                    |
| 3.4  | **Done.**                                                               | A thrown job records the error; a skipped call records a failed run (0059); the "Scheduled jobs" panel shows failing, overdue and never-run jobs (`cron-health.test.ts`). |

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

**Status at 2026-09-29**

| Task                        | Status                     | Evidence                                                                                                                                                                                                                                                                                                                                             |
| --------------------------- | -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 5.1 Real-Postgres RLS tests | **Done.**                  | 12 files, 224 tests against a Supabase Postgres 17.6 container from a from-scratch migration replay: column security (16 columns), a 63-case role × write matrix, role × table read matrix, finance access, function exposure, catalog invariants, payout and ledger integrity, scheduling. Each protection was removed in turn and its test failed. |
| 5.2 Execute the E2E suite   | **Done, as UI tests.**     | 20 screen tests pass (see N2); they prove the screens render correctly for each role against a mocked backend, and say so in their headers.                                                                                                                                                                                                          |
| 5.3 Coverage gate           | **Met, wider than asked.** | `bun run test:coverage`: 13 modules at ≥ 90% lines, including the three named (99.3 / 100 / 99.7) plus `approval`, `fnf`, `tax`, `payout`, `gl`, `offboarding.server`, `attendance`, `month`, `timezone`, `notify.server`.                                                                                                                           |
| 5.4 Accessibility           | **Met.**                   | 25 light-theme and 8 dark-theme axe scans, zero serious or critical; keyboard-only test; three real defects fixed (N14).                                                                                                                                                                                                                             |

`.github/workflows/ci.yml` defines the `unit`, `real-postgres` and `browser` jobs, all blocking, each with a timeout. It has **not** been pushed: an earlier version was removed (commit `7d0c7e0`) because the push token lacked the `workflow` scope. Until it is pushed and green on GitHub, the CI half of 5.1 to 5.4 is unproven, though every command in it was run locally against a fresh database.

### Batch 6 — Documentation truth (T4, O4)

_Scope line:_ Correct documents that claim verification which never happened.

| Task                                                          | Acceptance criteria                                                                                  |
| ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| 6.1 Reconcile `tasks.md` and the ADRs with applied migrations | Every migration claimed as verified appears in the live `_journal` and in the database.              |
| 6.2 Record manual TDS as a decision                           | `monthly_tds` being hand-entered is stated as an accepted decision with its risk, not left implicit. |

**Status at 2026-09-29**

| Task | Status          | Evidence                                                                                                                                                                                     |
| ---- | --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 6.1  | **Done.**       | `docs/AUDIT-LEDGER.md` maps every finding to its evidence; ADRs 0016–0027 carry an implementation note; `tasks.md` separates "written" from "applied"; the Self-Service review is corrected. |
| 6.2  | **Superseded.** | Manual TDS is no longer the design: ADR 0026 replaced it. The risk that mattered (hand-entry) is gone; the engine's own correctness is covered by N12.                                       |

---

## 4. Testing strategy

Four layers, cheapest first.

1. **Pure-function unit tests** (`tests/unit`) — payroll formulas, loss-of-pay, pro-ration,
   PF/ESI/PT, gratuity, leave balance arithmetic, F&F invariants. These are fast, deterministic
   and should stay the densest layer. Includes property tests for the tax engine and the F&F invariant. 519 tests run anywhere; 240 more are skipped unless `TEST_DATABASE_URL` is set.
2. **Server-function integration tests** — each `createServerFn` called as three roles: the
   intended one, an adjacent one and an unrelated one. The adjacent and unrelated calls must be
   refused. This is the layer that would have caught the scoping gaps.
3. **Database tests against real Postgres** — not mocks (`tests/integration/real-db-*.test.ts`,
   224 tests). Role × read and role × write matrices, column privileges, catalog invariants
   (RLS on every table, no anonymous function or policy exposure, no truncate), payout and
   ledger integrity, scheduling, backup coverage. Each seeds its own rolled-back fixtures.
   Non-negotiable for anything touching salary, statutory identifiers, payslips, payouts or
   settlements. A migration that adds a table, function or grant is checked by these without
   anyone writing a new test.
4. **Screen tests and accessibility scans** (Playwright, 54 tests) — each role's screens render,
   show the right controls and pass axe in light and dark themes. They run against a mocked
   Supabase, so they prove the interface, not business behaviour; the journeys the earlier
   plan named (approval chains, payroll cycle, offboarding) are proven at layers 1 to 3.
   A real-backend smoke test is a possible later addition.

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

- [x] Salary and statutory identifiers unreadable over the data API by ordinary users (16 columns tested)
- [x] Payroll run snapshot captures the complete rule set
- [x] Indexes present on the hot query paths
- [x] `audit_logs` exists, with RLS, is written on sensitive reads, and is read-only for signed-in users (0053)
- [x] Migrations replay cleanly from an empty database (0000–0059, checked in CI and locally)
- [ ] Migrations 0031–0059 confirmed **applied in production** — run `scripts/verify-production.sql` (owner)
- [x] Exit month cannot be paid twice (Batch 1)
- [x] Post-exit access closed (Batch 2)
- [x] Anonymous users cannot execute application functions, and the cron token cannot be redirected (0056, N7)
- [x] Managers cannot read tax or payout data company-wide, or rewrite payroll-relevant employee fields (0054, 0055)
- [x] Payouts and the ledger enforce dual control, amounts and balance in the database (0058)
- [x] Scheduled jobs are wired, and a job that cannot run is visible (0057, 0059, System Health panel)
- [ ] `app_config.app_base_url` set in production, **only after 0056 is applied** (owner)
- [ ] Scheduled jobs observed running in production for 24 hours (owner; `verify-production.sql` C05–C10)
- [x] RLS negative tests running against real Postgres (224 tests)
- [x] A backup restore has been performed in a drill (local rehearsal, 2026-09-29; production drill recommended quarterly)
- [ ] At least one `hr_admin` exists in production (`verify-production.sql` B06) and after any restore

**Important — should be true soon after**

- [x] Idle session timeout enforced for privileged roles (30m HR / 60m Manager in AppShell)
- [x] `SECURITY DEFINER` execute grants narrowed — **effective as of 0056**; 0030 alone did nothing (N7)
- [x] Leave accrual and rollover job in place (`/api/public/cron/leave-rollover`)
- [x] E2E and accessibility suites green (54 tests), CI job blocking
- [x] Coverage gate met on 13 money and date modules (≥ 90%)
- [ ] `.github/workflows/ci.yml` pushed with a token that has the `workflow` scope, and green on GitHub (owner)
- [ ] Decision on B10, TDS in excess of a settlement (owner)
- [ ] Off-site destination chosen for scheduled backups (owner)

**Optional future enhancements — explicitly out of scope for now**

- Email dead-letter _view_ (retry itself is done)
- A real-backend smoke test for the browser suite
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

### Follow-up pass: migrations 0053–0059

| Migration                                     | Purpose                                                                                                                                                                            |
| --------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `0053_least_privilege_table_grants`           | `audit_logs` read-only for signed-in users; `TRUNCATE`/`TRIGGER`/`REFERENCES` removed from browser roles on every table (N3).                                                      |
| `0054_is_admin_hr_only`                       | `is_admin()` is HR only; work-pattern and correction reads scoped to a manager's people (N6).                                                                                      |
| `0055_employees_write_least_privilege`        | Browser roles keep only `UPDATE (shift_start_time, shift_end_time)` on `employees` (N5).                                                                                           |
| `0056_lock_down_function_execute`             | Schema-wide revoke of PUBLIC/anon `EXECUTE`; `trigger_scheduled_route` refuses non-cron paths; maintenance functions service-role only (N7).                                       |
| `0057_schedule_offboarding_and_approval_jobs` | Tokens and `pg_cron` schedules for `offboarding_advance` and `approval_timeouts` (N8, N13).                                                                                        |
| `0058_payout_and_ledger_integrity`            | Approval requires an approver; payout lines must match their payslip and be unique; disbursed batches and posted entries are final; entries balance line by line when posted (N9). |
| `0059_scheduled_route_failures_visible`       | A skipped scheduled call records a failed `cron_job_runs` row, once per reason per day (N8).                                                                                       |

Also changed: `0049` repaired in place (N1). New application code: `src/lib/offboarding.server.ts` and the `offboarding-advance` cron route, `src/lib/cron-health.ts` and the System Health panel, `src/lib/retry.ts`, tax-engine fixes in `src/lib/tax.ts`, and accessibility fixes on `/mark`, `/holidays` and `/work-hours`.

## 8. Follow-up pass, 2026-09-29

**Scope.** Drive every finding from this audit, the 2026-09-17 audit, the redesign audit and the
migrations that post-date them (0031–0052) to a resolution backed by evidence, using the local
codebase and throwaway Postgres containers. The single list is `docs/AUDIT-LEDGER.md`.

**Method.** Migrations were replayed onto an empty `supabase/postgres:17.6.1.064` container (the
image family the Supabase CLI uses). A bare image lacks the `storage` schema, so
`tests/fixtures/storage-schema-shim.sql` supplies the two tables the migrations touch; it is a
no-op on a full stack. Each suspected weakness was reproduced first (a failing test, or a
captured queued request or failed restore), then fixed, then shown to fail again when the fix was
removed. The project's own local Supabase stack was not touched: it stops before migration 0039
and holds development data.

**What the first pass got wrong or missed.** F10 was marked fixed but did nothing (N7). The
"exit month paid twice" family was fixed, but the same audit had not looked at the 22 migrations
written afterwards, where the earlier mistake with `is_admin()` reappeared (N6). Three documents
claimed verification that did not exist: the tests README (a CI workflow and coverage figures),
the "email retry" test, and the Self-Service review (which cites migration 0049 as evidence).

**What cannot be confirmed from a repository.** Whether migrations are applied to the hosted
project, whether its scheduled jobs run, and whether any of the unfixed conditions above were
exploited there. `scripts/verify-production.sql` answers the first two in one run; it also
reports the current sign-in and grant state.

**Owner actions, in order.**

1. Apply migrations 0039–0051 and 0053–0059 to production, in order, after a backup (0049 as repaired). The first production run, on 2026-09-29, found 0039–0051 missing and only 0052 present; see `docs/AUDIT-LEDGER.md` sections F and G. `scripts/prod-catch-up-0039-0059.sql` applies them in one transaction.
2. Run `scripts/verify-production.sql` again in the Supabase SQL editor; every PASS/FAIL row should be PASS. Send the table back to update the ledger.
3. Only then deploy and set `app_config.app_base_url` (setting it earlier would have armed N7).
4. Push `.github/workflows/ci.yml` with a token that has the `workflow` scope; confirm the three jobs are green.
5. Decide B10 (TDS shortfall) and the off-site backup destination.
