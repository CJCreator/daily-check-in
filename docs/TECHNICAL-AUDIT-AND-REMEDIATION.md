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

| Area | Verdict |
| --- | --- |
| Architecture & conventions | Sound. One server-function pattern, applied consistently across 14 modules. |
| Authentication | Sound. Supabase auth, closed signup, invitation-based onboarding. |
| Authorization | Sound in design. All 71 server functions authenticate; admin client only after a role check. |
| Database design | Good. 30 migrations, RLS on every business table, immutability triggers on published payroll and settled F&F. |
| Column-level PII | **Was broken, now fixed.** Salary and statutory identifiers are no longer readable by ordinary users. |
| Payroll correctness | **One material defect found and fixed** (rule snapshot dropped statutory settings). Two F&F defects remain open. |
| Input validation | Works but is entirely hand-rolled; `zod` is a dependency yet unused. |
| Error handling | Adequate; user-facing messages are plain. Server errors are not centrally recorded. |
| Performance | Good after this pass — 14 indexes added on the hot query paths. |
| Operational resilience | **Weakest area.** The work-session cron endpoint has never actually run in production. |
| Test suite | 88 unit/integration tests pass. RLS tests use a mock, not Postgres. E2E and accessibility suites have never been executed. |

Three things would have caused real harm and have been corrected in this pass: statutory
deduction settings were silently ignored by every payroll run, salary and tax identifiers were
readable over the data API by any signed-in user, and the hottest queries had no indexes.

---

## 2. Findings

Severity key: **C** critical (wrong money or data exposure), **H** high, **M** medium, **L** low.

### 2.1 Fixed in this pass

| # | Sev | Finding | Impact | Resolution |
| --- | --- | --- | --- | --- |
| F1 | C | `createPayrollRun` copied only 9 of 16 `salary_rules` columns into the immutable run snapshot, discarding PF rate, PF ceiling, ESI rate, ESI ceiling, week-off pattern and custom week-off days. | Every run billed statutory deductions at hardcoded defaults; six-day teams had Saturdays mis-marked as loss of pay. Wrong net pay on every payslip for any team with non-default rules. | Snapshot now copies all 16 fields. NULLs are preserved as `null` so sparse inheritance still falls back correctly (`Number(null) === 0` would have silently pinned a rule to zero). |
| F2 | C | `base_salary`, `pan`, `uan`, `esi_number`, `monthly_tds` were granted to the `authenticated` role. Only the interface hid them; any signed-in user could read every colleague's salary and tax identifiers over the REST API. | Company-wide compensation and statutory PII leak. | Column grants revoked; `anon` loses all access to `employees`. HR reads them through `listStatutoryDetails` / `listBaseSalaries`, which run as service role after a role check. |
| F3 | H | NFR-4.1 PII access logging existed and was unit-tested but was never called and never persisted. | No forensic trail for sensitive data access. | `audit_logs` table created (HR-readable, service-role writable, RLS on). `listStatutoryDetails` now writes an audit entry on every read. |
| F4 | H | No indexes on the hot paths: leave request lookups, attendance by employee and date, payslips by run, unread notifications. | Full scans that degrade sharply past a few thousand rows. | 12 indexes added (see migration `0029_audit_logs_perf_indexes_pii_column_grants.sql`). |
| F5 | M | Two migration files (0027, 0028) existed on disk but had never been applied to the live database; two more were orphaned. | The schema in git did not match production — exactly how an earlier permission gap survived. | Consolidated and applied; orphaned files deleted; journal corrected. |

### 2.2 Open — payroll and settlement correctness

| # | Sev | Finding | Impact |
| --- | --- | --- | --- |
| O1 | C | The exit month can be paid twice: ordinary payroll pro-rates it and the F&F settlement pro-rates it again, independently. | A leaver can be overpaid a full month's salary. |
| O2 | H | F&F hardcodes a 50% basic split and a 30-day divisor instead of reading the same `salary_rules` that payroll uses. | Settlement figures disagree with payslips for any team on non-default rules. |
| O3 | H | `scopeEmployees` (`src/lib/blockers.server.ts`) does not exclude offboarded employees. | Leavers stay in payroll runs even with an active settlement. |
| O4 | M | Income tax is a manually typed `monthly_tds` figure, not a calculation. | Documented behaviour, but a hand-entry risk on every payslip. |

### 2.3 Open — security

| # | Sev | Finding | Impact |
| --- | --- | --- | --- |
| S1 | H | The per-job `cron_secrets` fallback compares tokens with plain `!==`, not a timing-safe comparison. The primary `LOVABLE_CRON_SECRET` path is timing-safe. | Theoretical token recovery through timing on the fallback path. |
| S2 | M | 19 `SECURITY DEFINER` functions are executable by `anon` and 19 by `authenticated` (Supabase linter). Most re-check the caller internally, but the surface is wider than it needs to be. | Unreviewed privileged surface. |
| S3 | M | Session idle-timeout constants exist in `src/lib/security.ts` and are unit-tested, but no client enforces them. | HR sessions stay alive indefinitely on shared machines. |
| S4 | L | Validation is hand-rolled in every `.validator()`. It is thorough, but `zod` is declared and unused. | Inconsistency risk as new functions are added. |

### 2.4 Open — operational resilience

| # | Sev | Finding | Impact |
| --- | --- | --- | --- |
| R1 | H | The work-session sweep endpoint returns 404 on the live site — the route exists in code but the app was never redeployed. Check-in reminders, check-out reminders and auto-checkout have therefore never run in production. | The whole reminder feature is inert for real users. |
| R2 | M | `cron_job_runs` only ever records `approval_timeouts`, with `items_processed` 0 since 17 Sep. Other jobs fire but log nothing. | No visibility into whether scheduled work succeeded. |
| R3 | M | No leave accrual/rollover job exists. | Balances drift from policy over time. |
| R4 | M | Alumni access has no 90-day expiry enforcement. | Former staff keep portal access indefinitely. |
| R5 | M | Notice-period attendance and leave are not blocked; a settled employee's login is not terminated, and `/mark` is still reachable by direct link for an alumnus. | Post-exit activity is possible. |
| R6 | L | No documented backup/restore drill and no email send retry. | Recovery time is unknown. |

### 2.5 Open — tests and documentation

| # | Sev | Finding |
| --- | --- | --- |
| T1 | H | RLS negative tests run against a hand-written mock, not real Postgres. This is precisely why F2 and the earlier attendance-codes gap survived undetected. |
| T2 | M | The E2E and axe-core accessibility suites have never been executed. |
| T3 | M | Coverage on `payroll.ts`, `leave-balance.server.ts` and `chain-flow.server.ts` is unmeasured against the ≥90% target. |
| T4 | L | `tasks.md` and some ADRs claim migrations were verified that had not been applied. Documentation asserts verification it did not perform. |

---

## 3. Remediation plan

Ordered by financial and data-exposure impact. Batches are independent and can be taken as
separate follow-up prompts.

### Batch 1 — Exit-month pay and settlement correctness (O1, O2, O3)

*Scope line:* Make the exit month payable exactly once and make F&F read the same salary rules
payroll uses.

| Task | Acceptance criteria |
| --- | --- |
| 1.1 Single source for the exit month | An employee with a last working day inside a payroll period is paid for that month either by the ordinary run or by the settlement, never both. A test asserts the sum of ordinary net pay and settlement earnings for the exit month equals one month's pro-rated entitlement. |
| 1.2 F&F reads `salary_rules` | Settlement uses the same `toParams` resolution as payroll: `basic_percentage` and `standard_days_per_period` come from the team rule, not literals. A team configured at 40% basic produces matching basic figures on the payslip and the settlement statement. |
| 1.3 Exclude leavers from payroll scope | `scopeEmployees` omits employees whose last working day precedes the period start, or who have a settled F&F. Creating a run after a settlement produces no payslip for that person. |
| 1.4 Regression guard | Existing F&F conservation invariant (Property 4: `min(net, recovery) = 0`) still holds for both demo settlements after the change. |

### Batch 2 — Post-exit access and notice period (R4, R5)

*Scope line:* Stop attendance, leave and portal access continuing after someone leaves.

| Task | Acceptance criteria |
| --- | --- |
| 2.1 Block attendance and leave in notice period where policy requires | Marking attendance after the last working day is refused by the database, not only hidden in the interface. |
| 2.2 Retire alumni write access | `/mark` returns a refusal for a settled employee reached by direct link; payslips and the settlement statement stay downloadable. |
| 2.3 Enforce the 90-day alumni window | Access to the alumni vault stops 90 days after the last working day; a test covers day 89 and day 91. |

### Batch 3 — Make scheduled work actually run and observable (R1, R2, R3)

*Scope line:* Deploy and instrument the cron jobs so reminders, timeouts and accrual verifiably run.

| Task | Acceptance criteria |
| --- | --- |
| 3.1 Redeploy so `/api/public/cron/work-sessions` responds | The endpoint returns 200 for an authorised call on the live URL and 401 without the token. |
| 3.2 Every job writes to `cron_job_runs` | Each scheduled job records start, finish, item count and any error. A query shows rows for all four jobs within 24 hours. |
| 3.3 Leave accrual / rollover job | A monthly job accrues and rolls forward balances subject to `max_cl_carry_forward`; a test asserts a full cycle. |
| 3.4 Failure visibility | A job that throws leaves a row with the error text rather than silence. |

### Batch 4 — Security hardening (S1, S2, S3)

*Scope line:* Close the remaining authorization and session gaps.

| Task | Acceptance criteria |
| --- | --- |
| 4.1 Timing-safe cron fallback | The `cron_secrets` comparison uses the same constant-time helper as the primary path. |
| 4.2 Narrow SECURITY DEFINER execute grants | `EXECUTE` is revoked from `anon` on every function that has no anonymous use; the linter count drops accordingly. |
| 4.3 Enforce idle timeout | An HR session idle past 30 minutes and a manager session past 60 is signed out client-side, using the existing constants. |
| 4.4 Audit coverage | Salary writes, role changes, payroll publication and settlement finalisation each write an `audit_logs` row. |

### Batch 5 — Test suite credibility (T1, T2, T3)

*Scope line:* Run the security and end-to-end tests against the real stack instead of mocks.

| Task | Acceptance criteria |
| --- | --- |
| 5.1 Real-Postgres RLS tests | Negative tests execute against a live Postgres with JWT claims per role. A test proves an ordinary user cannot select `base_salary` or `pan`. |
| 5.2 Execute the E2E suite | The offboarding and leave-approval journeys run green in CI. |
| 5.3 Coverage gate | `payroll.ts`, `leave-balance.server.ts` and `chain-flow.server.ts` report ≥90% line coverage. |
| 5.4 Accessibility | axe-core runs over the main screens with no serious or critical violations. |

### Batch 6 — Documentation truth (T4, O4)

*Scope line:* Correct documents that claim verification which never happened.

| Task | Acceptance criteria |
| --- | --- |
| 6.1 Reconcile `tasks.md` and the ADRs with applied migrations | Every migration claimed as verified appears in the live `_journal` and in the database. |
| 6.2 Record manual TDS as a decision | `monthly_tds` being hand-entered is stated as an accepted decision with its risk, not left implicit. |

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

| Operation | Target (p95) | Notes |
| --- | --- | --- |
| Sign-in to first screen painted | < 2.0 s | Cold, over the internet. |
| Attendance report, one month, one team | < 800 ms | Served by `idx_attendance_entries_emp_date`. |
| Attendance report, one month, whole company | < 2.0 s | The heaviest read in the product. |
| Mark or edit a single day | < 400 ms | Including the policy check. |
| Approvals inbox load | < 600 ms | Served by `idx_leave_requests_status_stage`. |
| Payroll run calculation, 500 employees | < 30 s | Background-safe; progress must be visible. |
| Payslip PDF generation | < 3 s | Per document. |
| Notification bell poll | < 200 ms | Served by `idx_notifications_user_unread`. |

Measure with the seeded demo company scaled up, not with an empty database. Record the numbers
in this document each time the schema changes.

## 6. Deployment-readiness checklist

**Critical — must be true before company-wide use**

- [x] Salary and statutory identifiers unreadable over the data API by ordinary users
- [x] Payroll run snapshot captures the complete rule set
- [x] Indexes present on the hot query paths
- [x] `audit_logs` exists, with RLS, and is written on sensitive reads
- [x] Migrations on disk match the live database
- [ ] Exit month cannot be paid twice (Batch 1)
- [ ] Post-exit access closed (Batch 2)
- [ ] Cron endpoints reachable on the live URL and logging runs (Batch 3)
- [ ] RLS negative tests running against real Postgres (Batch 5)
- [ ] A backup restore has been performed at least once in a drill

**Important — should be true soon after**

- [ ] Idle session timeout enforced for privileged roles
- [ ] `SECURITY DEFINER` execute grants narrowed
- [ ] Leave accrual and rollover job in place
- [ ] E2E and accessibility suites green in CI
- [ ] Coverage gate met on the three money-handling modules

**Optional future enhancements — explicitly out of scope for now**

- Automated income tax computation to replace the manual `monthly_tds` figure
- Email send retry with a dead-letter view
- Self-service correction requests for locked payroll periods
- Bulk payslip export as a single archive

No AI features, services or dependencies are proposed in any of the above.

## 7. Backend changes applied in this pass

Migration `drizzle/migrations/0029_audit_logs_perf_indexes_pii_column_grants.sql`, applied to
Supabase and committed:

- 12 performance indexes on leave requests, attendance entries, payroll runs, run overrides,
  work sessions, work breaks, payslips and notifications.
- `audit_logs` table: actor, action, entity type and id, JSON metadata, IP, user agent,
  timestamp; two indexes; RLS enabled; readable by `hr_admin`; writable by service role only.
- `employees` column grants: `anon` loses all access; `authenticated` keeps select/insert/update
  on safe columns only — `base_salary`, `pan`, `uan`, `esi_number` and `monthly_tds` are
  revoked; `service_role` retains full access.

Code changes: complete rule snapshot in `createPayrollRun`; the data-API employee selection no
longer requests revoked columns; new HR-only `listStatutoryDetails` server function with audit
logging; the employee editor and profile dialog read statutory identifiers through it.
