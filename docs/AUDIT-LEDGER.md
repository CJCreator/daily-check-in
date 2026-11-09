# Audit ledger

One row per finding, across every audit of this system, with its status and the evidence for it.
Last updated **2026-09-29**.

**Why this exists.** The 2026-09-17 audit found that "the migration file exists" had been treated as "the
schema is deployed", and that documents claimed verification that never happened. The same pattern was found
again on 2026-09-29 in the tests README, an "email retry" test, and a "24 of 24 passing" portal review.
So nothing here is marked resolved on a document's say-so: each row points at a test that fails if the fix
is removed, a query whose result can be read, or a decision record.

## Status values

| Status             | Meaning                                                                                      |
| ------------------ | -------------------------------------------------------------------------------------------- |
| **Resolved**       | Fixed in the repository and covered by evidence named in the row.                            |
| **Verified stale** | The audit's claim no longer holds: the code was checked and the condition is gone.           |
| **Accepted**       | A deliberate design decision, with the reason recorded.                                      |
| **Owner action**   | Cannot be done or confirmed from the repository (production state, credentials, a decision). |
| **Deferred**       | A conscious choice not to do it now, with the reason. Not a defect.                          |
| **Open**           | Known and unresolved.                                                                        |

"Resolved" describes the **repository**. Whether a migration is live in production is a separate question,
answered by `scripts/verify-production.sql`; rows that depend on it say so.

## Where things stand

| Source                                                                          | Rows | Resolved / stale | Accepted / deferred | Owner action | Open |
| ------------------------------------------------------------------------------- | ---: | ---------------: | ------------------: | -----------: | ---: |
| A. Technical audit (F1–F17, N1–N15, O4, R1, R6)                                 |   35 |               30 |                   2 |            2 |    1 |
| B. Earlier audit, 2026-09-17: verdict items                                     |   34 |               26 |                   5 |            3 |    0 |
| B. Earlier audit, 2026-09-17: prioritized fix list (restates the verdict items) |   16 |               13 |                   1 |            2 |    0 |
| C. Redesign audit (P1–P5 and items 1–15, some rows cover two items)             |   18 |               13 |                   5 |            0 |    0 |

These are counted from the status cells of the tables below, not estimated. A row that names more than one status
("Resolved / Deferred", "Resolved in repo · Owner action") is counted once, in its least-finished status, in the
order Open, Owner action, Accepted / deferred, Resolved / stale. Section D is 22 migrations (0031–0052), each with
the evidence named, and has no status column. Section E is 6 claims from the portal review, all corrected.

Read the counts as "what the rows below say", not as a score: one Owner-action row (running the production
script) gates several Resolved rows in practice.

---

## A. Technical audit — `docs/TECHNICAL-AUDIT-AND-REMEDIATION.md`

### First pass

| ID  | Item                                                       | Status                                  | Evidence                                                                                                                                                              |
| --- | ---------------------------------------------------------- | --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| F1  | Run snapshot dropped 7 of 16 rule columns                  | Resolved                                | Snapshot copies all fields, `null` preserved (`src/lib/payroll.functions.ts`).                                                                                        |
| F2  | Salary and tax identifiers readable by any signed-in user  | Resolved                                | Migrations 0029, 0038, 0055; 16 sensitive columns tested in `tests/integration/real-db-column-security.test.ts`.                                                      |
| F3  | PII access logging never called or persisted               | Resolved                                | `audit_logs` (0029), `recordAuditLog` in `src/lib/security.ts`; table is read-only for signed-in users (0053).                                                        |
| F4  | No indexes on hot paths                                    | Resolved                                | 12 indexes in 0029, present on a from-scratch replay (`tests/integration/apply-migrations.test.ts`).                                                                  |
| F5  | Migration files not matching the live database             | Resolved in repo · **Owner action**     | Replay from empty succeeds; production state via `scripts/verify-production.sql` rows A01–A22.                                                                        |
| F6  | Exit month paid twice                                      | Resolved                                | `src/lib/fnf.functions.ts`; `tests/unit/fnf-finalize-recompute.test.ts`, `tests/unit/fnf.test.ts`.                                                                    |
| F7  | F&F ignored `salary_rules`                                 | Resolved                                | `src/lib/fnf.functions.ts` loads rules with sparse inheritance.                                                                                                       |
| F8  | Leavers stayed in payroll scope                            | Resolved                                | `src/lib/blockers.server.ts`.                                                                                                                                         |
| F9  | Cron secret compared with `!==`                            | Resolved                                | `safeCompareTokens` in `src/lib/security.ts`, used by all five cron routes.                                                                                           |
| F10 | `SECURITY DEFINER` functions executable by anonymous users | **Resolved by 0056** (0030 did nothing) | `tests/integration/real-db-function-exposure.test.ts`; ADR 0028.                                                                                                      |
| F11 | Idle timeout unenforced                                    | Resolved                                | `src/components/AppShell.tsx` (30 min HR, 60 min manager and team lead).                                                                                              |
| F12 | Audit logging missing on financial writes                  | Resolved                                | `recordAuditLog` calls in `src/lib/payroll.functions.ts`, `src/lib/employee.functions.ts`, `src/lib/bulk-salaries.functions.ts`, `src/lib/fnf.functions.ts`.          |
| F13 | No leave accrual or rollover job                           | Resolved                                | `src/routes/api/public/cron/leave-rollover.ts`, `src/routes/api/public/cron/leave-accrual.ts`; schedules in 0039; `tests/integration/real-db-scheduled-jobs.test.ts`. |
| F14 | Post-exit attendance and alumni window                     | Resolved                                | `can_edit_attendance` (0030), `alumni_access_active` (0042); `tests/integration/real-db-fnf-notifications-access.test.ts`.                                            |
| F15 | Live-database test could pass vacuously                    | Resolved                                | `tests/fixtures/real-db.ts` seeds its own rows and sets both claim settings.                                                                                          |
| F16 | Migration test could run against `DATABASE_URL`            | Resolved                                | `tests/integration/apply-migrations.test.ts` reads `TEST_DATABASE_URL` only; `.env.example` warns.                                                                    |
| F17 | Coverage gate and README claims                            | Resolved                                | `scripts/check-coverage.ts` (13 modules at 90%); `tests/README.md` corrected.                                                                                         |

### Follow-up pass — findings N1–N15

| ID  | Item                                                                    | Status                                    | Evidence                                                                                                                                                                   |
| --- | ----------------------------------------------------------------------- | ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| N1  | Migration 0049 could not run; seeded an unpaid `paid_leave`             | Resolved                                  | `tests/unit/migration-payroll-treatments.test.ts`; replay in `tests/integration/apply-migrations.test.ts`.                                                                 |
| N2  | Browser suite failing, scanning the skeleton, asserting mock-only flows | Resolved (as screen tests)                | `tests/e2e/*.spec.ts`, `tests/a11y/accessibility.spec.ts`, `tests/fixtures/global-warmup.ts`; 54 tests pass.                                                               |
| N3  | Default privileges on `audit_logs`, `TRUNCATE` on every table           | Resolved                                  | Migration 0053; `tests/integration/real-db-catalog-invariants.test.ts`.                                                                                                    |
| N4  | First sign-up becomes HR admin when no roles exist                      | Accepted, documented and tested           | ADR 0005 addendum; `tests/integration/real-db-signup-closed.test.ts`. Check `scripts/verify-production.sql` B06 after any restore.                                         |
| N5  | Managers could rewrite payroll-relevant employee fields directly        | Resolved                                  | Migration 0055; `tests/integration/real-db-write-matrix.test.ts`.                                                                                                          |
| N6  | `is_admin()` included managers; tax and payout data exposed             | Resolved                                  | Migration 0054; `tests/integration/real-db-finance-access.test.ts`.                                                                                                        |
| N7  | 28 functions anonymously callable; cron token could be redirected       | Resolved. **Apply before `app_base_url`** | Migration 0056; `tests/integration/real-db-function-exposure.test.ts`; ADR 0028.                                                                                           |
| N8  | `approval-timeouts` unscheduled in the database; skips left no trace    | Resolved                                  | Migrations 0057, 0059; `tests/integration/real-db-scheduled-jobs.test.ts`, `tests/integration/real-db-scheduled-route-failures.test.ts`, `tests/unit/cron-health.test.ts`. |
| N9  | Payout and ledger invariants missing                                    | Resolved                                  | Migration 0058; `tests/integration/real-db-payout-ledger-integrity.test.ts`; ADR 0029.                                                                                     |
| N10 | Backup omitted 9 tables; restore never worked on a real database        | Resolved                                  | `scripts/dr-drill.ts` (45 of 45 tables); `tests/integration/real-db-backup-coverage.test.ts`, `tests/unit/restore-two-pass.test.ts`; `docs/runbooks/backup-restore.md`.    |
| N11 | "Email retry" test tested itself; no real retry                         | Resolved                                  | `src/lib/retry.ts`; `tests/unit/retry.test.ts`; wiring guard in `tests/integration/external-integrations.test.ts`.                                                         |
| N12 | Tax engine: no surcharge relief; NPS cap wrong in old regime            | Resolved                                  | `src/lib/tax.ts`; `tests/unit/tax-engine-invariants.test.ts`; ADR 0026 addendum.                                                                                           |
| N13 | Nothing advanced notice to clearance; re-initiate could regress         | Resolved                                  | `src/lib/offboarding.server.ts`, `src/routes/api/public/cron/offboarding-advance.ts`, 0057; `tests/unit/offboarding-advance.test.ts`.                                      |
| N14 | Accessibility: `/mark` contrast, unlabelled selects                     | Resolved                                  | 25 light-theme and 8 dark-theme axe scans in `tests/a11y/accessibility.spec.ts`.                                                                                           |
| N15 | React "state update on an unmounted component" dev warning              | **Open (low)**                            | Seen once during the role-guard redirect test; no page error; source not located. Add a console-error assertion when it is found.                                          |

### Residual

| ID  | Item                                 | Status              | Evidence / next step                                                                                                                                                                        |
| --- | ------------------------------------ | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| O4  | Manual `monthly_tds`                 | Verified stale      | Superseded by ADR 0026 and migration 0050; the engine is covered by N12.                                                                                                                    |
| R1  | Scheduled jobs running in production | **Owner action**    | Tooling done (N8). Production is behind (section G). Apply 0039–0051 and 0053–0059, run `scripts/verify-production.sql`, then deploy and set `app_config.app_base_url`, then check C05–C10. |
| R6  | Email retry and dead-letter view     | Resolved / Deferred | Retry: N11. A dead-letter _view_ is deferred; failures are stored as `failed` in `notification_emails_sent` and shown to the sender.                                                        |

---

## B. Earlier audit — `docs/AUDIT-2026-09-17.md`

### Verdict items

| Section          | Item                                                                                 | Status                      | Evidence                                                                                                                                                                                          |
| ---------------- | ------------------------------------------------------------------------------------ | --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1 Spec fidelity  | Leave balance: block vs LOP conversion                                               | Resolved (as audited)       | `computePayslip` (`src/lib/payroll.ts`).                                                                                                                                                          |
| 1                | Advisory "N days left" text                                                          | **Resolved**                | `src/components/LeaveBalanceSummary.tsx`, `src/lib/leave-balance-summary.ts`; `tests/unit/leave-balance-summary.test.ts`; screen test in `tests/e2e/03-standard-leave-approval.spec.ts`.          |
| 1                | Team-lead attendance edit, UI vs database                                            | Resolved (as audited)       | `can_edit_attendance`; write matrix in `tests/integration/real-db-write-matrix.test.ts`.                                                                                                          |
| 1                | Skip-level rejection reason optional                                                 | Resolved                    | The server requires a non-empty reason (`src/lib/approvals.functions.ts`, "A reason is required to reject a request").                                                                            |
| 1                | Gratuity boundary and tenure approximation                                           | Accepted                    | Exactly 5.0 years is eligible; tenure uses `floor(days/365.25)`, which can differ by a day near leap years. Recorded, no change.                                                                  |
| 1                | F&F invariant; bulk onboarding; holiday calendar; deletion guardrail; schema vs spec | Resolved (as audited)       | Replay from empty (`tests/integration/apply-migrations.test.ts`); F&F property tests.                                                                                                             |
| 2 Security       | Policies use shared helpers; duplicates consolidated                                 | Resolved                    | `tests/integration/real-db-catalog-invariants.test.ts`; `is_admin()` corrected (N6).                                                                                                              |
| 2                | `base_salary`; PAN / UAN / ESI column grants                                         | Resolved                    | F2.                                                                                                                                                                                               |
| 2                | NFR-4.1 PII access logging                                                           | Resolved                    | F3.                                                                                                                                                                                               |
| 2                | Published payroll and settled F&F immutability                                       | Resolved (as audited)       | Triggers; extended to payouts and ledger by 0058.                                                                                                                                                 |
| 2                | HR and manager idle timeouts                                                         | Resolved                    | F11.                                                                                                                                                                                              |
| 3 Business logic | TDS manual                                                                           | Verified stale              | ADR 0026.                                                                                                                                                                                         |
| 3                | TDS in excess of the gross settlement                                                | **Owner action**            | Decision B10 below.                                                                                                                                                                               |
| 3                | Mid-period leaver paid twice                                                         | Resolved                    | F6.                                                                                                                                                                                               |
| 3                | Leave accrual and rollover schedule                                                  | Resolved                    | F13, N8.                                                                                                                                                                                          |
| 4 Offboarding    | `notice_period` to `clearance_pending` never advances                                | Resolved                    | N13.                                                                                                                                                                                              |
| 4                | Re-running `initiateOffboarding`                                                     | Resolved                    | N13 (`nextOffboardingStatus`).                                                                                                                                                                    |
| 4                | Settlement drafted while clearances are pending                                      | Accepted                    | Drafting is allowed so the numbers can be seen; **finalising** is refused while any clearance is pending (`src/lib/fnf.functions.ts`). ADR 0022 note.                                             |
| 4                | Attendance and leave not blocked in notice period                                    | Accepted                    | People serving notice keep working to their last day; refusal starts after it and at settlement (F14).                                                                                            |
| 4                | Alumni 90-day expiry                                                                 | Resolved                    | F14.                                                                                                                                                                                              |
| 4                | Sign-in not terminated at settlement                                                 | Resolved                    | `ban_duration` in `src/lib/fnf.functions.ts` and `src/lib/employee.functions.ts`.                                                                                                                 |
| 5 Data integrity | Legacy zero-salary and blank-statutory payslips                                      | **Owner action**            | `scripts/verify-production.sql` D02 counts zero-net payslips; correct in data if any remain.                                                                                                      |
| 5                | Orphans, archived codes, deleted teams; bulk-upload growth                           | Resolved (as audited)       | —                                                                                                                                                                                                 |
| 6 Operations     | Cron monitoring pull-only                                                            | Resolved / Deferred         | Failures and missed runs are now visible (N8, `src/components/ScheduledJobsHealth.tsx`). **Push** alerts are deferred; the optional heartbeat ping (`CRON_HEARTBEAT_URL`) exists on three routes. |
| 6                | Rollover job monitoring                                                              | Resolved                    | F13, N8.                                                                                                                                                                                          |
| 6                | Independent payroll backup                                                           | Resolved / **Owner action** | Tooling complete and drilled (N10). Scheduling and the off-site destination are owner decisions.                                                                                                  |
| 6                | Email retry                                                                          | Resolved                    | N11.                                                                                                                                                                                              |
| 6                | Zoho Cliq failures non-blocking                                                      | Resolved (as audited)       | `tests/integration/external-integrations.test.ts`.                                                                                                                                                |
| 7 Tests          | RLS tests incomplete; RLS tests run against a mock                                   | Resolved                    | 13 files, 239 tests in `tests/integration/real-db-*.test.ts`, incl. `tests/integration/real-db-read-matrix.test.ts` and `tests/integration/real-db-fnf-notifications-access.test.ts`.             |
| 7                | E2E never executed; accessibility never run                                          | Resolved                    | N2, N14.                                                                                                                                                                                          |
| 7                | Coverage below 90%                                                                   | Resolved                    | `scripts/check-coverage.ts`: `approval`, `attendance`, `month`, `timezone`, `notify.server` all ≥ 90%.                                                                                            |
| 7                | Performance benchmarks measure no real latency                                       | **Deferred**                | Needs a deployed environment and a load profile; `tests/perf` stays as pure-function micro-benchmarks.                                                                                            |
| 8 Documentation  | `.kiro/specs/daily-check-in-app/tasks.md` claims; ADR status; project documentation  | Resolved                    | `.kiro/specs/daily-check-in-app/tasks.md` legend and definition of done; ADRs 0016–0027 "Implementation status"; snapshot notice in `docs/PROJECT-DOCUMENTATION.md`.                              |
| 8                | Open Questions and "decisions needed" unrecorded                                     | Resolved                    | Answered in `.kiro/specs/daily-check-in-app/requirements.md`; decisions listed in section F below.                                                                                                |

### Prioritized fix list

| Item                                               | Status       | Where                                          |
| -------------------------------------------------- | ------------ | ---------------------------------------------- |
| A1 PAN/UAN/ESI                                     | Resolved     | F2                                             |
| A2 PII log                                         | Resolved     | F3                                             |
| A3 Manager timeout                                 | Resolved     | F11                                            |
| A4 Legacy payslips                                 | Owner action | `scripts/verify-production.sql` D02            |
| B5 Exit month                                      | Resolved     | F6                                             |
| B6 Ban at settlement                               | Resolved     | `src/lib/fnf.functions.ts`                     |
| B7 Notice-period block                             | Accepted     | See section 4 above                            |
| B8 Alumni window                                   | Resolved     | F14                                            |
| B9 Clearance gate, re-initiate, auto-advance       | Resolved     | N13; finalise gate                             |
| B10 TDS excess                                     | Owner action | Section F                                      |
| D15 Real Postgres                                  | Resolved     | Section 7 above                                |
| D16 Role matrix                                    | Resolved     | Read and write matrices; F&F and notifications |
| D17 Browser suites                                 | Resolved     | N2, N14                                        |
| D18 Coverage                                       | Resolved     | Section 7 above                                |
| E19 `.kiro/specs/daily-check-in-app/tasks.md`/ADRs | Resolved     | Section 8 above                                |
| E20 Open Questions                                 | Resolved     | Section 8 above                                |

---

## C. Redesign audit — `docs/audits/redesign-audit.txt`

| Item                                                  | Status         | Evidence                                                                                                                                                                                                                                  |
| ----------------------------------------------------- | -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P1 StatusChip bypasses the palette                    | Deferred       | Cosmetic. Contrast was checked, not assumed: 25 light and 8 dark axe scans of loaded screens show no violations. The chips render only with data, which the browser mock does not supply, so a chip-specific scan is a possible addition. |
| P2 Dashboard tints outside the palette                | Deferred       | Same.                                                                                                                                                                                                                                     |
| P3 Colour-only status signalling                      | Resolved       | `StatusChip` adds a default icon per intent (`INTENT_ICONS`, `src/components/StatusChip.tsx`).                                                                                                                                            |
| P4 Dead prototype code in the bundle                  | Verified stale | The `prototype` folder under `src/components/home/` and the prototype switcher component were removed (git commit `1c8c436`, 2026-09-18).                                                                                                 |
| P5 axe-core never executed                            | Resolved       | N14.                                                                                                                                                                                                                                      |
| 1 Remove prototype code                               | Verified stale | As P4.                                                                                                                                                                                                                                    |
| 2, 3 Palette migration                                | Deferred       | As P1, P2.                                                                                                                                                                                                                                |
| 4 Dead `.dark [data-attendance-cell]` rule            | Resolved       | `src/routes/_authenticated/mark.tsx` now sets the attribute.                                                                                                                                                                              |
| 5 Alumni banner colours                               | Verified stale | The named component (`HomeHero`) no longer exists; alumni now use `src/components/home/AlumniVault.tsx`. Amber chips remain in `src/components/home/ApprovalInbox.tsx` (cosmetic, with P1).                                               |
| 6 Document CockpitHome as final design                | Resolved       | "Design Update" section of `docs/AUDIT-2026-09-17.md`.                                                                                                                                                                                    |
| 7 StatRow "Applied" hint                              | Verified stale | The text is not in the current code.                                                                                                                                                                                                      |
| 8 `animate-in` utilities                              | Resolved       | `tw-animate-css` is imported in `src/styles.css`.                                                                                                                                                                                         |
| 9 Bulk-mode empty state                               | Verified stale | The bulk toggle renders only when requests exist (`src/components/home/ApprovalInbox.tsx`); the ordinary empty state applies otherwise.                                                                                                   |
| 10 `type="button"` on custom buttons                  | Verified stale | Every `<button>` in `src/components/home/` is typed.                                                                                                                                                                                      |
| 11 Emoji in the status select                         | Verified stale | None present in `src/components/HrWorkHoursDashboard.tsx`.                                                                                                                                                                                |
| 12–13 Keyboard-shortcut hints, link a stat to a panel | Deferred       | Polish.                                                                                                                                                                                                                                   |
| 14 Storybook                                          | Deferred       | Nice to have.                                                                                                                                                                                                                             |
| 15 Dev-only prototype switcher                        | Verified stale | The prototype code is gone.                                                                                                                                                                                                               |

---

## D. Migrations 0031–0052, reviewed for the first time

These postdate the technical audit's schema review. Every one replays from an empty database, has row-level security
where it creates a table, and is covered by the schema-wide invariants; the "extra" column names what else was checked.

| Migration | Topic                                                  | Extra assurance                                                                                                       |
| --------- | ------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------- |
| 0031      | attendance-code usage index                            | Replay.                                                                                                               |
| 0032      | payroll run freshness                                  | `scripts/verify-production.sql` A02.                                                                                  |
| 0033      | team and tax-id reads scoped                           | `tests/integration/real-db-policies.test.ts`.                                                                         |
| 0034      | terminating approval stages                            | `tests/unit/approval-chain.test.ts`.                                                                                  |
| 0035      | payroll lifecycle and constraints                      | `scripts/verify-production.sql` A03.                                                                                  |
| 0036      | access control (WP3)                                   | `tests/integration/real-db-read-matrix.test.ts`, `tests/integration/real-db-write-matrix.test.ts`.                    |
| 0037      | team-lead RLS                                          | Same matrices (team lead persona).                                                                                    |
| 0038      | employee sensitive columns revoked                     | `tests/integration/real-db-column-security.test.ts`.                                                                  |
| 0039      | balances by leave type; accrual idempotency; schedules | `tests/integration/real-db-scheduled-jobs.test.ts`; `tests/unit/wp4-leave-engine.test.ts`; hardened by 0056 and 0059. |
| 0040      | comp-off de-duplication                                | `tests/unit/money-modules-coverage.test.ts`.                                                                          |
| 0041      | optional-holiday quota                                 | `tests/unit/f40-optional-holiday.test.ts`.                                                                            |
| 0042      | offboarding lifecycle and work-session lockout         | `tests/integration/real-db-fnf-notifications-access.test.ts`; `scripts/verify-production.sql`.                        |
| 0043      | team department                                        | `scripts/verify-production.sql` A06.                                                                                  |
| 0044      | work-session hardening                                 | Catalog invariants; `tests/unit/work-sessions.test.ts`.                                                               |
| 0045      | company logo and branding storage                      | Storage shim in `tests/fixtures/storage-schema-shim.sql`; `scripts/verify-production.sql` A07.                        |
| 0046      | payroll customisation                                  | `tests/unit/customization.test.mjs`.                                                                                  |
| 0047      | payslip breakdown and bank details                     | Bank columns tested in `tests/integration/real-db-column-security.test.ts`.                                           |
| 0048      | employee master data expansion                         | Personal and tax columns tested (16 total); salary history covered by backup coverage.                                |
| 0049      | granular timekeeping and attendance                    | **Repaired (N1).** `tests/unit/migration-payroll-treatments.test.ts`.                                                 |
| 0050      | income tax and TDS engine                              | **Access corrected (N6)**; engine corrected (N12).                                                                    |
| 0051      | pay distribution and general ledger                    | **Access corrected (N6)**; **integrity added (N9)**.                                                                  |
| 0052      | payroll cross-scope overlap guard                      | `tests/integration/payroll-overlap-db.test.ts`.                                                                       |

Not done: a line-by-line review of each migration's data statements. What was done is replay, schema-wide
invariants, the role matrices, and a targeted read of the four migrations that add money or personal data
(0047 to 0051).

---

## E. Self-Service Portal review — claims re-checked

`.scratch/Self-Service Portal Review/reviews/self-service-portal-review.md` declared 24 of 24 elements passing.
Its header now carries the corrections; this table records each claim that did not hold.

| Claim                                     | Status    | Note                                                                                         |
| ----------------------------------------- | --------- | -------------------------------------------------------------------------------------------- |
| Holiday auto-conversion in migration 0049 | Corrected | 0049 contains none; and could not run until repaired (N1).                                   |
| SSO and TOTP MFA integration              | Corrected | No MFA enrolment or verification in the app; a Supabase Auth capability that is not exposed. |
| WCAG 2.1 AA conformance                   | Corrected | Untrue when written; true after N14 and now scanned in both themes.                          |
| Data isolation and PII masking            | Corrected | Managers had wider access than stated (N5, N6, N7); fixed and tested.                        |
| 365 tests passing                         | Corrected | Now 759 (519 run without a database).                                                        |
| "24 of 24" overall                        | Corrected | Superseded by this ledger.                                                                   |

---

## F. Owner actions and decisions, in order

1. **Bring production up to date: apply migrations 0039–0051, then 0053–0059, in that order.** The 2026-09-29 check (section G) found production is missing 0039–0051 as well as 0053–0059; only 0052 is present. 0049 goes in as repaired. `scripts/prod-catch-up-0039-0059.sql` does this in one all-or-nothing transaction, with a preflight and a postflight that abort it; it was rehearsed on a database rebuilt to production's state and reached 31 PASS, 14 INFO, 0 FAIL. Take a backup first, and apply everything through 0056 in one sitting: 0039 creates `app_config` and `trigger_scheduled_route`, and 0056 is what locks them down. If production is migrated with drizzle's migrator, do not trust it to catch up: it compares only the newest recorded timestamp, and 0052's journal timestamp (2026-09-25) is later than 0039–0051's (2026-09-18), so it would skip them. Migration files in git are not deployment.
2. **Run `scripts/verify-production.sql` again** in the Supabase SQL editor. Every PASS/FAIL row should read PASS. Send the table back; this ledger's production-dependent rows are updated from it.
3. **Only then deploy and set `app_config.app_base_url`.** Setting it before 0056 would have armed N7. Then confirm rows in `cron_job_runs` for all five jobs (`scripts/verify-production.sql` C05–C10) and 200 with the token, 401 without, on `/api/public/cron/work-sessions`.
4. **Push `.github/workflows/ci.yml`** with a token that has the `workflow` scope (removed once, commit `7d0c7e0`), and confirm `unit`, `real-postgres` and `browser` are green on GitHub.
5. **Decide B10:** when TDS alone exceeds a settlement, record the shortfall explicitly and include it in the recovery demand (recommended), or keep dropping it. It is a statutory and product call.
6. **Choose the off-site destination** for scheduled backups, and schedule `scripts/backup-db.ts` (encrypt first; see the runbook).
7. **Optional:** a real-backend smoke test for the browser suite; push alerts for missed jobs; a dead-letter view for failed emails; a load test in a deployed environment.

## G. Production check, 2026-09-29

`scripts/verify-production.sql` was run in the Supabase SQL editor on the production database (export taken
16:12). It returned 45 rows: **9 PASS, 22 FAIL, 14 INFO**. Sections A to E describe the repository; this is what
production looked like the same day. It is a snapshot: the rows below stay true only until the migrations in
section F are applied and the script is run again.

| Finding                                       | Rows                                                       | What it means                                                                                                                                                                                                                            |
| --------------------------------------------- | ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Migrations 0039–0051 are not applied; 0052 is | A04–A13 FAIL, A14 PASS; C02 and D03 error (tables missing) | Leave accrual and `app_config`, comp-off, bank and personal columns, salary history, work patterns, tax tables, payout and ledger tables, the `branding` bucket and the SL/AL/UL/ABS codes are absent.                                   |
| Migrations 0053–0059 are not applied          | A15–A22, B04, B05, C04                                     | The exposures in the next table are live.                                                                                                                                                                                                |
| Migration tracking                            | A23, A24                                                   | Drizzle's newest recorded entry is 0052's timestamp (2026-09-25); no `supabase_migrations` table exists. The tracker's full list decides how to catch up (section F, step 1).                                                            |
| Passing                                       | A01–A03, A14, B01–B03, C01, D01                            | `audit_logs`, payroll freshness and input hash, the overlap guard, no readable sensitive employee columns, row-level security everywhere, no anonymous or PUBLIC row policies, `pg_cron` and `pg_net`, no unknown attendance treatments. |
| Informational                                 | B06, D02, D04, D05                                         | 3 `hr_admin` accounts (N4 is not a concern); 1 payslip with zero net pay (legacy finding A4, correct in the data); 11 audit-log rows; no notice-period backlog.                                                                          |

**Exposures that are live in production today** (fixed in the repository, waiting on migrations 0053–0056):

- Signed-in users can write `audit_logs` (A15), and `anon` and `authenticated` hold `TRUNCATE` on every public table
  (B05). The Supabase REST API does not expose `TRUNCATE`, so reaching it needs a direct database connection as
  those roles, but the safety net is missing (N3).
- `is_admin()` still counts managers (A16), and signed-in users hold direct insert and delete on `employees` and
  update on `join_date` (A17, A18). Any policy that relies on `is_admin()` treats managers as admins (N5, N6).
- Anonymous users can execute the public functions (B04), including helpers such as `has_role` and `is_admin` and
  the maintenance function `purge_stale_bulk_uploads`. About 200 of the names listed are `btree_gist` helpers that
  live in `public` because 0035 creates the extension without a schema. They belong to the extension and are owned
  by a superuser, so a migration role cannot revoke from them; 0056 and check B04 now leave extension-owned
  functions out and cover every function the application defines. The cron-token
  redirect at the heart of N7 is **not** present, because `trigger_scheduled_route` and `app_config` do not exist
  yet (A19, C02). That protection ends when 0039 is applied, which is why 0056 must follow it in the same sitting.

**Scheduled jobs in production** (R1): three `pg_cron` jobs exist (`approval-timeout-sweep`,
`purge-stale-bulk-uploads`, `work-session-sweep`). None has run in the last 24 hours (C10); `approval_timeouts`
last succeeded on 2026-09-19 and `work_sessions` has never run (C05, C06). Only two of the five jobs have a token
in `cron_secrets` (C04). Leave accrual, leave rollover and offboarding advance cannot run until 0039 and 0057 are in.

## H. Keeping this true

| What stops it drifting                                                                  | Where                                                                                                       |
| --------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Migrations replay from empty; access, integrity, scheduling and backup coverage checked | CI job `real-postgres`, `tests/integration/real-db-*.test.ts`                                               |
| The production verification script itself is run against a fresh database on every push | CI job `real-postgres`, last step                                                                           |
| A migration cannot add a table, function or grant without these tests noticing          | `tests/integration/real-db-catalog-invariants.test.ts`, `tests/integration/real-db-backup-coverage.test.ts` |
| Money and date modules stay at ≥ 90% line coverage                                      | `scripts/check-coverage.ts`, CI job `unit`                                                                  |
| Screens stay accessible in both themes                                                  | `tests/a11y/accessibility.spec.ts`, CI job `browser`                                                        |
| "Written" is not "applied"                                                              | Definition of done in `.kiro/specs/daily-check-in-app/tasks.md`; `scripts/verify-production.sql`            |
