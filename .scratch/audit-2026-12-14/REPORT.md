# CheckInDaily — Full Review and Remediation Plan

Date: 14 Dec 2026 · Branch reviewed: `main` (2afbf40) · Status: complete, not committed
Everything here is read-only. No application code was changed and nothing was run against any database.

---

## 1. Executive summary

**Overall health: solid foundations, with a few real money and access risks to fix first.**

- The database is strongly locked down. Every table has row-level security on. Every privileged database function sets its search path. The browser role cannot write sensitive employee columns. Payroll is locked after publish by database triggers, not only app code.
- The typecheck and unit tests pass. The real-database integration suite runs in CI against a Postgres that replays every migration. That's a strength most small HRMS projects don't have.
- The main gaps are in what is *not* tested or enforced end to end. The payroll finalize and publish flow, and the leave approval flow, are never run by a test against a real database. Browser tests and the coverage gate exist but never run in CI, and the README describes a CI that doesn't exist.

**Top risks (plain English):**

1. **Two people pressing "publish payroll" at the same moment can break payslips.** The losing click deletes the PDF files the winning click just saved, leaving published payslips with missing files. (PY-01, High, verified)
2. **Some salary and payslip actions don't require the second sign-in step, even though the rest of the app does.** The browser page checks it, but a direct call to a salary function does not. (SEC-01, High, verified)
3. **Payroll and approval flows have no real end-to-end test.** The money-out step is checked by text-matching the source code, not by running it. (QA-04, QA-05, High/Medium)
4. **Recovery is untested.** Backups are encrypted and run nightly, but nobody has a stated recovery time or data-loss window, and the restore is only tested manually, from sample data, roughly quarterly. (QA-10, High)
5. **Half-day leave pairs on the same date will probably fail** because an old unique index was never updated. (BE-AL-09, Medium, confirmed in migrations, live database unverified)
6. **HR can overwrite or delete payslip PDF files directly**, bypassing publish checks and the audit log. (DB-02, Medium, verified)
7. **Security headers may not be applied on Vercel at all**, and the content security policy only reports problems and never blocks them. (FE-01/SEC-06, SEC-07/FE-02, Medium, unverified/verified)

**What I could and could not verify**
- **Verified by running:** typecheck (app and tests), unit tests (2,799 pass), integration and perf tests (69 pass, 676 skip because no test database is configured), scoped lint (0 errors, 262 warnings).
- **Verified by reading code:** most findings are backed by a specific file and line. The ones I opened myself are marked "verified" in section 3.
- **Could not verify:** the live Supabase database (grants, indexes, policies, auth settings), the live Vercel configuration (headers, environment variables, branch protection), the full `eslint .` run (it hung and was stopped), and the asset budgets with a fresh build (the build writes to the local `.vercel` folder, so I didn't run it).

---

## 2. Scope and method

### 2.1 What was inspected
- All 1,090 tracked files, excluding `.claude/` worktree copies. Concentrated reads on:
  - `src/lib/**` (payroll, tax, FnF, leave, attendance, auth, cron, server functions)
  - `src/routes/**`, `src/components/**`, `src/features/**` (frontend)
  - `drizzle/migrations/**` (206 files, 164 SQL) and `drizzle/schema.ts`
  - `.github/workflows/*.yml`, `package.json`, `vite.config.ts`, `public/_headers`, `src/server.ts`
  - `tests/**` (unit, integration, e2e, a11y, perf) and `scripts/**`
  - `README.md`, `AGENTS.md`, `docs/**`

### 2.2 Commands run and results

| Command | Result | Log file |
|---|---|---|
| `bun run typecheck` | **PASS** (exit 0) | `.scratch/audit-logs/typecheck.log` |
| `bun run typecheck:tests` | **PASS** (exit 0) | `.scratch/audit-logs/typecheck-tests.log` |
| `bun test tests/unit` | **PASS**: 2,799 pass, 0 fail, 235 files, 13,486 assertions | `.scratch/audit-logs/unit.log` |
| `bun test tests/integration tests/perf` | 69 pass, **676 skip**, 0 fail. Skips are expected: no `TEST_DATABASE_URL` is set, so every live-database test skips. | `.scratch/audit-logs/integration-perf.log` |
| `bunx eslint src tests scripts` | **0 errors, 262 warnings** (mostly `no-explicit-any`) | `.scratch/audit-logs/lint-scoped.log` |
| `bun run lint` (full, `eslint .`) | **Did not finish.** Hung for over an hour with no output and was stopped. Cause not found. | `.scratch/audit-logs/lint.log` |
| `bun scripts/check-budgets.ts` | Exit 0, but **bundle sizes were not measured** (no build present). CI runs the build first, so CI is not affected. See FE/QA notes. | `.scratch/audit-logs/budgets.log` |
| `bun run build` | **Not run.** It writes to `.vercel/output`, a local Vercel link folder. | — |
| `db:*`, `seed*`, `backup*`, `restore*`, `cron:sync-secrets:prod`, `grant-admin`, `dr-drill` | **Not run.** Production-touching. | — |

### 2.3 Lead spot checks (done by hand, not by an agent)
- `.env.production` has never been committed to git (`git log --all -- .env.production` is empty).
- `drizzle/migrations/0106_seed_compoff_expiry_cron_secret.sql` contains **no secret value**. It only inserts a route name. Not a finding.
- The "`needs_recalc` does not exist" line in the unit log is a **mocked error path** in `tests/unit/unconfirmed-day.test.ts`. The column is created by migration `0134`. Not a bug in production code, but `drizzle/schema.ts` does not include it (see DB-05).
- CI (`.github/workflows/ci.yml`) runs: lint, typecheck, typecheck tests, unit tests, production build, asset budgets, and a job with real Postgres running integration and perf tests. It does **not** run e2e, a11y, or the coverage gate.
- The Security headers code exists in `src/server.ts:66-100`.

### 2.4 Limitations
- No live database, Vercel, or Supabase dashboard access. Anything that depends on live settings is marked UNVERIFIED.
- Security and RLS tests were read, not run.
- Agents reviewed in parallel by area (frontend, attendance/leave, payroll/FnF, database, auth/cron, QA/devops). Their findings were spot-checked where severity was High or security-related. Lower-severity claims are reported with the agent's evidence and marked UNVERIFIED where I didn't confirm them.
- Statutory rates and thresholds were **not** checked against any authoritative source. Everything statutory is marked **needs compliance verification**.

### 2.5 Housekeeping
- Created one untracked folder: `.scratch/audit-2026-12-14/` (this report). Nothing else changed. `git status` was clean before the audit.

---

## 3. Findings

**Severity key:** Critical = stop-ship, data/money at risk now. High = real risk, fix soon. Medium = real gap, plan it. Low = polish or hygiene.

**No Critical findings.** Several High findings were downgraded or upgraded during verification (see notes on individual IDs).

### 3.1 Findings table

| ID | Area | Title (plain English) | Severity | Evidence | Impact | Recommended fix |
|---|---|---|---|---|---|---|
| **PY-01** | Payroll | Two "publish" clicks at once can delete the winning run's payslip PDFs | **High** (verified) | `src/lib/payroll.server.ts:2842-2860` (upload to fixed path `${employee}/${run.id}.pdf`, `upsert: true`); `:1418-1440` (failure cleanup removes the same paths) | Published payslips point at missing files | Claim the run first. Skip cleanup when the run is already published. Or upload to a per-attempt path and copy after commit. |
| **SEC-01** | Auth / Payroll | Salary, audit-export and statutory-ID functions don't require the second sign-in step, though the page does | **High** (verified) | `src/lib/payroll.functions.ts:27` (`setBaseSalary`) has no `requireTwoStepSession`. The check is in ~13 places only (`payroll.functions.ts:182,206,228`, `employee.functions.ts:444,512,593,621`, etc.). The page guard `src/routes/_authenticated/route.tsx:61-75` is the only other check. | An HR/Admin with a password-only session can call salary functions directly | Enforce two-step sign-in centrally in `requireSupabaseAuth` for HR/Admin, or add the check to every salary, audit and PII function |
| **QA-03** | QA / CI | Browser tests and the coverage gate never run in CI | **High** | `.github/workflows/ci.yml:33-79` (no Playwright or coverage step). `docs/ci-budgets.md:23` calls a11y merge-blocking, which is false. | Regressions in leave, payroll and offboarding journeys reach `main` undetected | Add a Playwright job and run `test:coverage` in the check job |
| **QA-04** | QA / Payroll | Payroll finalize and publish are not run by any test against a real database | **High** | `src/lib/payroll.server.ts:1658,2760`. `createPayrollRunCore` has no test caller. Finalize/publish cores are only text-scanned (e.g. `tests/unit/unconfirmed-day.test.ts:443`). | The step that moves money is tested by string-matching source code | Add a real-Postgres test that runs create, calculate, finalize, publish |
| **QA-10** | QA / DR | No stated recovery time or data-loss window, and restore is untested in automation | **High** | `docs/runbooks/backup-and-restore.md:68-70,96`. No RPO/RTO anywhere in docs. `scripts/dr-drill.ts:9`. `tests/integration/real-db-backup-coverage.test.ts:203-204` skips in CI. | A failed or corrupt backup might not be noticed until it's needed | State RPO/RTO. Schedule a monthly job that downloads and decrypts the latest backup and checks it opens |
| **PY-02** | Payroll | A published payslip with an empty PDF link can be edited in the same update | Medium | `drizzle/migrations/0142_pii_anonymise_more.sql:90-98`. The guard allows any change when `pdf_url` goes from empty to set, with no check on other columns. | Pay figures can change after publish in this edge case | Compare all other columns, as the finalized branch does |
| **PY-03** | Payroll | Part-month pay uses a different day count from full-month pay | Medium | `src/lib/payroll.ts:1319-1327`, `:1081-1090`, `:1178-1190`, `:1215` | Joiners and leavers paid unevenly across months (e.g. day-2 joiner in a 31-day month paid in full) | Owner decision: one divisor for part-month pay and LOP. Add a test for 31-day months |
| **PY-04** | Payroll | Statutory deductions are silently reduced when pay is low | Medium | `src/lib/payroll.ts:584-607`, `:1590-1605` | Employer working papers and Form 16 show reduced amounts with no warning | Raise an attention item whenever a statutory component is capped |
| **PY-05** | Payroll | Payslip PF is rounded to paise, ECR paper rounds to whole rupees | Medium | `payroll.ts:1472` vs `payroll-reports.functions.ts:300-316` | Payslip and ECR can differ by up to ₹0.50 per person. **Needs compliance verification** of the PF rounding rule | Confirm the rule with the CA, then use one rule |
| **PY-06** | Payroll / Tax | Tax slabs, rebate, standard deduction and cess are hard-coded for FY 2025-26 with no dates | Medium | `src/lib/tax.ts:14-38` (named `FY2025_26`), `:364`, `:342-356`, `:140-170`. **Needs compliance verification** of every figure. | FY 2026-27 payroll will use the 2025-26 constants unless someone edits the code | Make the tax table a per-year lookup. Fail loudly when a run's year has no table |
| **PY-07** | Payroll / Tax | After the cutoff, unverified proofs drop to zero and TDS jumps | Medium | `src/lib/tax.ts:420-450`, `:437`; `src/lib/tax-payroll.server.ts:686-709` (default cutoff 15 Feb) | Surprise TDS spike in Feb–Mar for employees with unverified proofs | Attention item before cutoff listing affected employees |
| **PY-08** | Payroll / FnF | Gratuity and encashment use today's basic pay, not last-drawn wage history | Medium | `src/lib/fnf.server.ts:344-346,676-677`, `src/lib/fnf.ts:193-226`. **Needs compliance verification** of the wage definition. | Could under- or over-state gratuity and encashment | Confirm wage definition. Read from salary history at last working day |
| **PY-10** | Payroll | A finalized run can be reopened after its payment batch is cancelled, even if the bank has paid | Medium | `drizzle/migrations/0145_payroll_reopen_draft.sql:228-236` | Money paid and the run's numbers can disagree | Require the batch to show "not paid" or "recalled", or require a second approver |
| **BE-AL-01** | Attendance | Check-out shows an error for anyone with two same-day rows (e.g. half-day leave plus a punch) | Medium | `src/lib/worktime.server.ts:40-47` (`maybeSingle`), called at `worktime.functions.ts:370` after the session closes | Confusing error on a closed day | Read a list and pick the right row. Don't fail check-out if comp-off credit fails |
| **BE-AL-02** | Leave | Expired comp-off is not removed from next year's carried-forward balance | Medium | `src/lib/leave-balance.server.ts:1423, 1486-1500` (never calls `recalculateCarryForward`); rollover at `:553-640` | Expired days remain usable in the new year | Recalculate carry-forward after expiry |
| **BE-AL-03** | Leave | Comp-off expiry is two writes with no rollback, and errors are ignored | Medium | `leave-balance.server.ts:1400, 1477, 1486-1500` | Credit marked expired while the balance is not reduced, and nothing retries | Do it in one SQL function, like `approve_comp_off_credit` |
| **BE-AL-04** | Leave | Comp-off minimum-hours check uses elapsed time, ignoring breaks | Medium | `leave-balance.server.ts:1136` vs fallback `:1138-1150` | A 4h15 stretch with a 45-minute break passes the 4-hour rule. **Needs policy verification.** | Use net worked minutes in both paths |
| **BE-AL-06** | Attendance | Auto-logout sweep can overwrite a real check-out and hides write failures | Medium | `worktime.server.ts:155-165`, `~830-840` | A person who checks out as the sweep runs loses their real time. Notifications go out even if the write fails | Add `check_out_at IS NULL` guard. Count and notify only on success |
| **BE-AL-08** | Leave | Two approvals at once can push a leave balance negative | Medium | App check is a plain read (`leave-approval.server.ts:314`). SQL approval adds days with no floor check in `drizzle/migrations/0141_require_aal2_sensitive_rpcs.sql` (`transition_request`). | Negative balances | Put the balance check inside `transition_request` under the existing row lock |
| **BE-AL-09** | Leave | Half-day pair on one date will probably fail with a raw database error | Medium (**confirmed in migrations; live database unverified**) | `drizzle/migrations/0003_leave_approval_workflow.sql:34-36` creates unique index `leave_requests_active_day (employee_id, date) WHERE status IN ('pending','approved')`. `0110_slot_based_half_day_attendance.sql` adds `slot` to `leave_requests` but never drops this index. App allows first-half plus second-half (`approvals.functions.ts:325-340`). | Morning + afternoon leave on the same day fails | Replace with `(employee_id, date, slot)`. Check `pg_indexes` in production first |
| **BE-AL-10** | Leave | Submitting leave is several writes with a best-effort undo; a notification failure can cancel a valid request | Medium | `approvals.functions.ts:419-560` (undo at `:545-556` ignores errors; notify at `~500` inside the try) | Valid requests deleted on a flaky notification. Orphan rows | Make the insert one database function. Move notifications outside the try |
| **BE-AL-11** | Attendance | Attendance override is a chain of writes with no transaction | Medium | `approvals.functions.ts:1411-1503` | Half-applied overrides | One SQL function, or re-runnable steps |
| **DB-02** | Database / Security | HR Admin can change or delete payslip PDF files directly from the browser | Medium (verified) | `drizzle/migrations/0010_payslip_storage_policies.sql:25-36` (INSERT, UPDATE, DELETE policies on `payslips` bucket for `hr_admin`). Never replaced. | Bypasses publish checks, second factor and audit. Published files can be replaced | Drop write policies. Write files through the server only |
| **DB-01** | Database | A fresh database differs from production on three read policies | Medium (UNVERIFIED for production) | `scripts/migrate-supabase.ts:21` skips `0065_scope_company_profile_shift_reads.sql`, which exists nowhere else. The `USING (true)` policies from `0012:54`, `0018:45`, `0025:20` remain on `company_profile`, `work_shift_settings`, `company_holidays`. | A database built with the runner lets any signed-in user read these tables | Add a numbered migration that does what 0065 did |
| **DB-03** | Database / Security | Role check ignores some archived states | Low–Medium (**partly verified**) | `drizzle/migrations/0101_last_admin_guard_unified.sql:89-106`. `has_role` already excludes `active = false` and alumni/settled. It does **not** exclude other archive flags. The `is_archived` column (`0048:27`) is on a table I did not confirm. | Some departed staff may keep role access | Confirm which tables carry archive flags, then make `has_role` use the same test as `is_active_employee_standing` |
| **DB-04** | Database / Auth | Sign-up may allow account takeover of a pending employee | Medium (**UNVERIFIED**, needs dashboard check) | `drizzle/migrations/0115` trigger claims a pending employee by email. `supabase/config.toml` sets password rules only. | If hosted sign-up is open without email confirmation, someone who knows an email could claim the account | Confirm sign-up is off or confirmation is required in the Supabase dashboard. Record it in `config.toml` |
| **DB-05** | Database | Generated types are stale from migration 0120 onward | Medium | `src/integrations/supabase/types.ts` lacks `payroll_runs.needs_recalc` (0134), `employees.service_start_date` and `rehired_at` (0130), F&F columns (0127–0131), `reimbursement_*` (0136), and about 20 tables (`payment_batches`, `payroll_owners`, `mfa_*`, `pii_*`, etc.). `drizzle/schema.ts` is intentionally blank. | Unchecked column access. Code uses casts (`src/lib/attendance-correction.server.ts:154`) | Regenerate types. Add a CI check for drift |
| **DB-06** | Database | Helper columns used in access checks have no index | Medium | No index on `employees.skip_level_manager_id`, `reporting_manager_id`, `team_id`. Used in `0069_leave_requests_visibility_on_can.sql:31` and visibility helpers | Slower access checks as headcount grows | Add indexes |
| **FE-02** | Frontend / Security | Content security policy only reports; it doesn't block. Allows inline scripts | Medium (verified) | `src/server.ts:61-62, 90-92, 100` (`Content-Security-Policy-Report-Only`, `'unsafe-inline'`, TODO) | An injected script isn't blocked on a payroll/PII app | Nonce or hash the theme script (`src/routes/__root.tsx:153`), then enforce |
| **FE-01 / SEC-06** | Frontend / Ops | Caching and headers from `public/_headers` may not apply on Vercel | Medium (**UNVERIFIED**) | `public/_headers:1-11`. No `vercel.json` is tracked. `vite.config.ts:50-51` uses the Nitro Vercel preset. | Caching rules may be silently ignored in production | Move rules to `vercel.json` or Nitro `routeRules`. Verify live response headers |
| **FE-03** | Frontend | Several admin and HR screens have no error state in the route file | Medium | `src/routes/_authenticated/`: approvals, assets, audit-log, data-requests, data-retention, go-live, hr-reports, letters, pilot-reconciliation, policies, settings, work-hours | A failed load may show a blank or endless spinner. Child components may handle it (not checked per file) | Check children. Add a shared error and retry state |
| **QA-01** | Docs | README links to three documents that don't exist | Medium | `README.md:125,127`. `docs/` has no `PRODUCT-GUIDE.md`, `PROJECT-DOCUMENTATION.md`, `SEEDED-ONBOARDING-GUIDE.md` | Demo and persona instructions missing | Write them or remove the links |
| **QA-02** | Docs | `tests/README.md` describes a CI that doesn't exist | Medium (downgraded from High) | `tests/README.md:164-182` vs `ci.yml` (two jobs) | New maintainers assume coverage and e2e run in CI | Rewrite the section, or add the jobs (see QA-03) |
| **QA-05** | QA | "End-to-end" leave and payroll tests check screens only | Medium | `tests/e2e/03-*.spec.ts:1-6`, `06-*.spec.ts:1-6`, `09-*.spec.ts:1-7` (mocked Supabase; nothing approved or published) | Journeys look covered but aren't | Add one real-database journey each for leave approval and payroll publish |
| **QA-06** | QA | Many unit tests check that a string appears in source, not behaviour | Medium | About 100 of 236 unit files read source files; about 1,900 `toContain`/`toMatch` calls. Worst: `tests/unit/wp9-remediation.test.ts`, `a11y-focus-and-touch-targets`, `audit-db-payroll-reopen` | A real bug that keeps the strings passes; a clean refactor fails | Replace money and approval tests with behaviour tests |
| **QA-11** | Ops | Backups are never automatically pruned | Medium | `docs/runbooks/backup-and-restore.md:54` | Backups pile up, or someone deletes one by mistake | Add a prune step to `backup.yml` |
| **QA-12** | Ops | The only backup-failure alert is an email from GitHub | Medium | `.github/workflows/backup.yml:16`, `backup-and-restore.md:46` | One inbox is the only alarm. No check that the newest backup is recent | Add a "newest backup under 36 hours old" check |
| **QA-15** | Ops | Cron failure alerts are weaker than the ADR promises | Medium | ADR 0006 says "26 hours". `src/lib/cron-health.ts:61` allows 1.5× the interval (daily jobs flag after 36 h). Alert is an in-app notice. External heartbeat is optional (`.env.example:36-37`) | A silent scheduler failure is seen only if someone opens the health page | Make the heartbeat required in production. Update the ADR |
| **QA-19** | Docs | `ci-budgets.md` disagrees with `check-budgets.ts` | Medium | Doc: 250 KB initial JS, latency table. Script: 320 KB, latency "hard-coded constants, not measurements", exceljs budget 0 (`scripts/check-budgets.ts:12-14,37`) | Doc says "passing" on numbers that aren't measured | Rewrite the doc from the script |
| **QA-20** | DevOps | Can't confirm CI is a required check before deploy | Medium (**UNVERIFIED**) | `AGENTS.md:2` says `main` deploys straight to production. No branch protection tracked. | A broken build could still reach production | Turn on required checks, or gate deploys on CI |
| **QA-21** | DevOps | No written rollback runbook for risky migrations | Medium | `docs/runbooks/` has none. 29 of 206 migrations mention rollback. `scripts/migrate-supabase.ts:128` applies each file in a transaction, and `--dry-run` exists (`:46`) | "Works before and after" rule lives only in `AGENTS.md` | Write a short migration runbook: dry-run, snapshot, forward-fix |
| **QA-22** | Maintainability | Type-safety escape hatches concentrated in payroll | Medium | `src/lib` has 185 `as any` (127 excluding generated files). `payroll.server.ts` has 89. `eslint.config.js:59` sets `no-explicit-any` to warn, and CI has no `--max-warnings` | Compiler helps least where money moves | Cap warnings in CI, then ratchet down |
| **FE-04** | Frontend | No global "you are offline" banner | Low | `src/components/ui/responsive-list.tsx:69` is the only `navigator.onLine` use | Confusing failures when offline | Global banner |
| **FE-05** | Frontend | Wide tables may overflow on phones | Low | `src/components/policies/ExitPolicyPanel.tsx:405`, `LeaveRulesPanel.tsx:164`, `src/features/access/PermissionMatrix.tsx:35`, `PeopleRolesPanel.tsx:119`, `GrantHistoryPanel.tsx:85`, `src/components/BulkUploadFlow.tsx:302` | Layout breaks on mobile | Use `DataTableFrame` |
| **FE-06** | Frontend | Raw `<table>` and checkboxes instead of design-system components | Low | `src/components/ScheduledJobsHealth.tsx:83`, `src/components/home/TeamBlock.tsx:413`, `src/features/approvals/components/RejectDialog.tsx:95` | Visual and focus drift | Use `ui/table.tsx`, `ui/checkbox.tsx` |
| **FE-07** | Frontend / a11y | Select-all checkbox may lack an accessible name | Low (UNVERIFIED) | `src/components/home/TeamBlock.tsx:381` | Screen readers may announce it unnamed | Confirm label text |
| **FE-08** | Frontend | Theme toggle may flash the wrong theme | Low | `src/components/ThemeToggle.tsx:11` | Minor flash | Initialise from `<html>` class |
| **FE-09** | Frontend | Random values generated during render | Low (UNVERIFIED) | `src/features/payroll/helpers.ts:53`, `ItemizedDeductionsDialog.tsx:142` | Possible hydration mismatch | Generate in event handlers only |
| **FE-10** | Frontend / i18n | Time format is mixed (24-hour en-GB in one place) | Low | `src/features/approvals/components/UnconfirmedDaysSection.tsx:32` | Inconsistent display | One shared formatter |
| **FE-11** | Frontend / i18n | Weekday label has no explicit time zone | Low (UNVERIFIED) | `src/features/reports/ReportDialogs.tsx:236` | Wrong weekday possible near midnight | Pass `timeZone: "Asia/Kolkata"` |
| **FE-12** | Frontend | Oversized files | Low | `DeclarationForm.tsx` (1,142 lines), `PayslipTable.tsx` (944), `AppShell.tsx` (878), `payroll-runs.tsx` (853), `CockpitHome.tsx` (843) | Hard to review | Split opportunistically |
| **FE-13** | Frontend | Notification badge has no rollback snapshot | Low | `src/components/NotificationBell.tsx:88-102` | Badge may briefly flicker wrong | Snapshot, or accept (refetch corrects it) |
| **SEC-02** | Auth / Cron | A bad cron call still triggers a database read | Low | `src/lib/cron-job.server.ts:213-218`, `reject()` at `:173-199` | Cheap database reads per request | Count in memory, or skip for malformed tokens |
| **SEC-03** | Auth / Cron | Missing `CRON_SECRET` falls back to per-job tokens instead of failing closed | Low | `cron-auth.ts:14-16` (returns 500 for empty secret), then `cron-job.server.ts:213-225` tries the database | Still needs a valid token, but a missing env var silently changes the auth model | Fail closed in production with a logged error |
| **SEC-04** | Auth / Cron | Cron tokens stored in plain text in `public.cron_secrets` | Low | `0008_approval_timeout_cron.sql:6-13`; `scripts/sync-cron-secrets.ts:41-47`; read by `trigger_scheduled_route` (`0116:13-46`) | Anyone with database or backup access gets the live cron secret | Accept, or use per-job tokens checked in the database |
| **SEC-05** | Auth | No app-level rate limit on sign-in, password reset, invites, or the document-link POST | Medium | `src/routes/auth.tsx:83,103`, `set-password.tsx:217,254`, `api/public/document-link.ts` | Password guessing relies entirely on Supabase's own limits, which I couldn't check | Confirm Supabase auth rate limits and CAPTCHA (UNVERIFIED). Add an IP throttle to the document-link POST |
| **SEC-08** | Auth | Any signed-in user can make the server parse spreadsheets | Low | `src/lib/bulk-upload.functions.ts:13-39` (authentication only, no permission) | Server CPU use by any employee. Size and row limits exist | Require `people.edit` |
| **SEC-09** | Docs | Comment says a daily job re-runs leave accrual; the workflow is manual | Low | `src/routes/api/public/cron/leave-accrual.ts:20` vs `cron.yml:3-4` | Misleading for maintainers | Fix the comment |
| **BE-AL-05** | Attendance | Night-shift day attribution differs between attendance and comp-off | Low (product decision) | `src/lib/worktime.ts:206-246` vs `approvals.functions.ts:2205` vs `leave-balance.server.ts:1118-1128` | A Friday-night shift can earn comp-off on Saturday while attendance sits on Friday | Document one rule, or use one date everywhere |
| **BE-AL-07** | Attendance | Double-click on check-out or break start can overwrite data | Low | `worktime.functions.ts:358-366, 240-256` | Overwritten check-out time; possibly two open breaks (UNVERIFIED) | `check_out_at IS NULL` guard. Unique index on one open break per session |
| **BE-AL-12** | Leave | Withdrawing approved leave restores the balance in a second step | Low | `src/lib/attendance-correction.server.ts:120-133`, `restoreLeaveConsumption` clamps at 0 (`leave-balance.server.ts:~520`) | Crash between steps loses a day. Double call restores twice | One transaction, keyed to request id |
| **BE-AL-13** | Leave | Work-from-home punch may create a leave request with no approval route | Low (UNVERIFIED for triggers) | `approvals.functions.ts:2263-2275` | Orphan requests | Attach the chain on insert |
| **BE-AL-14** | Leave | Annual rollover runs once and has no retry | Low | `drizzle/migrations/0039_...sql:162-170` (`35 18 31 12 *`). Safe to re-run | If it fails on 1 January, nobody retries | Daily retry for the first week of January. "Rollover missing" health check |
| **BE-AL-15** | Leave | Leaver accrual depends on when the last working day is entered | Low | `leave-balance.server.ts:~725-770` | Full month credited if the date is entered late | Reconcile at final settlement |
| **BE-AL-16** | Payroll | Daily rate rounding differs between two paths | Low | `payroll.ts:1280` vs `:1383, :1391` | Differences of a few paise | One rounding rule |
| **BE-AL-17** | Attendance | Overtime rounding uses floats | Low | `worktime.ts:~480-507, 615-650` | Drift in weekly totals. **Needs compliance verification** | Compute in whole minutes |
| **BE-AL-18** | Audit | Audit row records the wrong actor id on leave-to-LWP conversion | Low | `leave-approval.server.ts:381` (passes `actor.employeeId`) | Audit points at wrong person | Use `actor.userId` |
| **BE-AL-19** | Attendance | Stale-session health check uses UTC date | Low | `src/lib/database-health.functions.ts:406` | Wrong count 00:00–05:30 IST. Display only | Use `getTodayInIst()` |
| **BE-AL-20** | Leave | If there is only one HR Admin, their own leave has no approver | Low (UNVERIFIED) | `0077_transition_request.sql:116-148`; `0141` | Leave waits for an override | Decide a second approver for the last HR stage |
| **PY-11** | Payroll | Owner Override lets one person prepare and publish their own run | Low (by design) | `0145:116-123`, `0127:62-72` | Bypass by design with reason and audit | Awareness only |
| **PY-12** | Payroll | Payroll register export is built from browser-supplied rows | Low | `src/lib/exportPayrollXlsx.functions.ts:389-404` | Server can't vouch for file contents | Build from stored payslips |
| **PY-13** | Payroll | Calculate may race with finalize | Low (UNVERIFIED) | `payroll.server.ts:1314-1349` | Stale hash on a finalized run in rare timing | Row lock during calculate |
| **DB-07** | Database | Browser role keeps SELECT on service-only tables | Low | `cron_secrets` (`0008:12-13`, no REVOKE). `anon` keeps table-level SELECT on most tables | One future policy mistake exposes cron tokens | `REVOKE ALL` on `cron_secrets` and `app_config` |
| **DB-08** | Database | Many functions callable by signed-in users by default | Low (UNVERIFIED for defaults) | `0056:62-81`; helpers like `is_payroll_owner(_user_id)` (`0123`) and `alumni_access_active(_employee_id)` take any id | Users can probe another person's role or alumni status | Revoke from `authenticated` where the browser doesn't call them. Add a test |
| **DB-09** | Database | No negative-value check on salary columns | Low | `0004:2` (`employees.base_salary` has no CHECK) | Bad write can store negative salary | `CHECK (base_salary >= 0)` |
| **DB-10** | Database | Deleting an employee or run cascades to history | Low | `0004:64,85-86`, `0048:97`, `0050:23,72`, `0120:26`, `0124:21` | Mitigated by triggers (`guard_employee_delete`, `0103 §8`) | Move to `ON DELETE RESTRICT` over time |
| **DB-11** | Database | Migration-runner comment is stale | Low | `scripts/migrate-supabase.ts:3` vs list at `:21-39` | Confusing | Fix comment |
| **DB-12** | Database | Migration numbering has duplicates and one gap | Low | 18 duplicated prefixes across 0065–0082; 0119 missing | Ordering relies on filenames and special cases | Document in migration README |
| **DB-13** | Database | Four early migrations can't safely re-run | Low | `CREATE TABLE` without `IF NOT EXISTS` in 0000, 0003, 0004, 0005 | Only matters if tracking is lost | None needed |
| **DB-14** | Database | Demo seed upserts the company profile | Low | `drizzle/seed.sql:5-20` (`ON CONFLICT ... DO UPDATE`) | Would overwrite real company profile if run in production | Refuse unless local |
| **QA-07** | QA | Property tests aren't seeded | Low | `tests/unit/payroll.test.ts:356`, `fnf.test.ts:227`, `tax-engine-invariants.test.ts:60` | Flaky-looking failures | Log seed in CI |
| **QA-08** | QA | `test:node` script is not run in CI | Low | `package.json:15` | `.mjs` tests may go stale | Fold in or delete |
| **QA-09** | QA | Restore drill skips silently in CI | Low | `tests/integration/real-db-backup-coverage.test.ts:203-204` | Restore test never runs in CI | See QA-10 |
| **QA-13** | Ops | Backup encryption key is a single secret | Low | `backup-and-restore.md:11`; `scripts/backup-db.ts:661` (AES-256-GCM confirmed) | Losing the key makes backups unreadable | Record who holds the offline copy |
| **QA-14** | Docs | Data-residency wording contradicts itself | Low | `backup-and-restore.md:26` ("data stays in India") vs `README.md:136` (ap-southeast-1) and `vite.config.ts:50` (sin1) | Unclear where data lives | Decide and state it plainly |
| **QA-16** | Docs | Cron workflow says 10 jobs; there are 11 | Low | `.github/workflows/cron.yml:3,8` vs `cron-health.ts:15-44` | Misleading manual fallback | Fix text |
| **QA-17** | Docs | Broken doc references | Low | `docs/AUDIT-LEDGER.md`, `docs/TECHNICAL-AUDIT-AND-REMEDIATION.md`, `CONTEXT.md`, `scripts/verify-production.sql`; ADRs 0011, 0012 have `file:///C:/Users/...` links | Dead ends | Fix or drop |
| **QA-18** | Docs | ADR 0029 names files that don't exist | Low | `docs/adr/0029...:49` (`src/lib/payout.ts`, `src/lib/gl.ts`) | Stale decision record | Amend ADR |
| **QA-23** | Maintainability | Very large files | Low | `payroll.server.ts` (3,169 lines), `approvals.functions.ts` (2,337), `fnf.server.ts` (2,186), `employee.functions.ts` (1,847), `payroll.ts` (1,786) | Hard to review | Split, with behaviour tests first |
| **QA-24** | Maintainability | Duplicated helpers | Low | 29 local `admin()` helpers; `formatRupees` in `employee.functions.ts:1234` and `format.ts:127` | Drift risk | Share one helper |
| **QA-25** | DevOps | Dependency overrides have no stated reason | Low | `package.json:39-42` (rolldown, uuid) | Future upgrades may break with no record | One-line reason beside each |
| **QA-26** | DevOps | CI workflow has no explicit permissions block | Low | `.github/workflows/ci.yml` | Default token scope | `permissions: contents: read` |
| **BUD-01** | DevOps | Budget script prints "PASS" for bundle sizes when no build exists | Low (**downgraded**: CI builds first) | `scripts/check-budgets.ts:317-327` | A local run without a build shows a false green | Make it fail when the build directory is missing |
| **LINT-01** | DevOps | Full `bun run lint` (`eslint .`) hung and produced no output | Low (**UNVERIFIED** cause) | `.scratch/audit-logs/lint.log` | Lint can't be confirmed from the documented command | Find the slow path. Scoped lint is clean (0 errors, 262 warnings) |

### 3.2 Detailed notes for High findings

#### PY-01 — Two publish clicks at once can delete the winning run's payslip PDFs (High, verified)
- **What happens:** Publishing uploads one PDF per employee to a fixed path, `${employee}/${run.id}.pdf`, with `upsert: true` (`src/lib/payroll.server.ts:2842-2860`). Both attempts write to the same path. The publish database call (`commit`) is guarded so only one attempt succeeds. When the losing attempt fails, its cleanup (`publishStagedPdfs`, `:1418-1440`) deletes every path it uploaded, including the path the winner is using.
- **Impact:** Published payslips point at missing files. Because published runs cannot change `pdf_url` (DB-level guard), the fix has to be a re-upload from the server.
- **Plan:** See item R0.1 (fix) and R1.1 (test).

#### SEC-01 — Second sign-in step is missing on salary and payslip functions (High, verified)
- **What happens:** The two-step sign-in check exists (`src/lib/mfa.server.ts:14`) and is called in about 13 server functions. It is missing from `setBaseSalary` (`payroll.functions.ts:27`), `commitSalaryBatch` (`bulk-salaries.functions.ts:250`), the salary edit inside `saveEmployee` (`employee.functions.ts:313`), `listAuditLogs` and `exportAuditLogs` (`audit-log.functions.ts:114,164`), `payslipDownloadUrl`, and `listStatutoryDetails` (`employee.functions.ts:969`). The page guard (`route.tsx:61-75`) is the only other check. Database-level second-factor checks cover only the payroll publish/finalize RPCs and request transitions (`0141`).
- **Impact:** An HR or Admin who signed in with only a password can call the server functions directly.
- **Caveat:** I did not confirm the company's policy on whether HR must use two-step sign-in. The app's own comments say payroll requires it. If that's the rule, this is High.
- **Plan:** See item R0.2 (fix) and R2.1 (one central check).

#### QA-03 — Browser tests and coverage gate never run in CI (High)
- **What happens:** `.github/workflows/ci.yml` runs lint, typecheck, unit tests, build, asset budgets, and a database job (integration and perf). It does not run Playwright e2e, the accessibility suite, or `test:coverage`. `tests/README.md:164-182` says the opposite.
- **Impact:** Regressions in leave, payroll and offboarding journeys reach `main` (which deploys straight to production, per `AGENTS.md:2`) without any browser check.
- **Plan:** See item R3.1.

#### QA-04 — No real-database test runs payroll finalize and publish (High)
- **What happens:** The database tests check triggers and immutability (`real-db-payroll-immutable.test.ts`), but the application-side create, calculate, finalize and publish functions are only text-scanned or unreached (`payroll.server.ts:1658, 2760`).
- **Impact:** The step that moves money is tested by matching strings in source code.
- **Plan:** See item R3.2.

#### QA-10 — No recovery time or data-loss window; restore is untested in automation (High)
- **What happens:** Backups are encrypted (AES-256-GCM, `scripts/backup-db.ts:661`) and run nightly. The runbook says a restore is "proven by a test restore each quarter" (`backup-and-restore.md:68`), but that is manual, local and uses sample data. No recovery-time (RTO) or data-loss-window (RPO) figure is stated anywhere in `docs/`. The automated restore test is skipped in CI (`real-db-backup-coverage.test.ts:203-204`).
- **Impact:** A corrupt or unreadable backup might not be noticed until it's needed.
- **Plan:** See item R3.3.

---

## 4. README-claim verification

| Claim (as written) | Source | Verdict | Evidence |
|---|---|---|---|
| "Vercel... Server functions run in `sin1` (Singapore)" | `README.md:133-134` | **Confirmed** | `vite.config.ts:50` sets `regions: ["sin1"]`. No `vercel.json`, so applies at build time only |
| "Every push to `main` deploys to production" | `README.md:132`, `AGENTS.md:2` | **Partly confirmed** | Vercel settings aren't in the repo. CI does not gate the deploy (QA-20) |
| "Zero-AI Determinism: all business logic... run as pure, deterministic TypeScript and SQL" | `README.md:45` | **Partly confirmed** | `tests/unit/no-ai-guardrail.test.ts` and property tests exist. Some unseeded property tests (QA-07) and a few `Date.now()` uses in logic (BE-AL-19 is display-only) |
| "Mathematical determinism, verifiability" | `README.md:7` | **Partly confirmed** | Same as above. Floats are used for money and rounded at each step, so this is not exact arithmetic (PY-05, BE-AL-16) |
| "Row-Level Security... ensures zero data leaks" | `README.md:46` | **Partly confirmed** | Every table has RLS on (`0000`–`0143`). Some functions run as the service role. "Zero" cannot be proven; DB-08, DB-02 and DB-01 are exceptions |
| "Zero unauthenticated data leaks" | `README.md:7` | **Partly confirmed** | Public routes are health, cron (secret-protected) and the document link (token-protected). Every server function checks auth (`requireSupabaseAuth`). Rate limits are missing (SEC-05) |
| "Post-publish immutability: payroll runs freeze salary rules into immutable snapshots" | `README.md:25` | **Confirmed** (database level) | `trg_payroll_runs_immutable` (0012) and the guard in `0145` block changes to published runs. Not exercised through the publish function (QA-04) |
| "Payslips with customizable letterhead" | `README.md:26` | **Unverified** | Not checked in this review |
| "Realistic 26-member organization hierarchy" | `README.md:111` | **Confirmed** | `scripts/seed-company.ts:9,5410` |
| "Run verification suite (11 automated integrity checks)" | `README.md:119` | **Contradicted** | `seed-company.ts:5324-5560` contains at least 18 core checks, plus Phase 6 checks. The script's own summary prints the total at `:6475` |
| "Supabase `pg_cron` calls `/api/public/cron/*`" | `README.md:139` | **Confirmed** | `0039_…:151-156`; 11 route files under `src/routes/api/public/cron/` |
| "Reads the app address from `public.app_config` (`app_base_url`)" | `README.md:140` | **Confirmed** | `0039_…:118`, `0059:49`. Inert until set |
| "Records each applied file... skips the historical sync duplicates" | `README.md:136-138` | **Confirmed** | `scripts/migrate-supabase.ts:19-37,84-95` |
| "CI runs the same three suites" (unit, integration, perf) | `ci.yml:5` | **Confirmed** | Integration runs in CI against real Postgres (`ci.yml:46-79`) |
| "Bun 1.3.8 pinned" | `README.md:57` | **Confirmed** | `ci.yml:30-31`; local `bun --version` = 1.3.8 |
| "Nothing unencrypted is uploaded or kept as an artifact" | `backup.yml:4` | **Confirmed** | `backup-db.ts:10-11,665`; local copy removed by the workflow |
| "If this job fails, GitHub emails the repository owner" | `backup.yml:16` | **Unverified** | GitHub account setting, not in the repo |
| "Proven by a test restore each quarter" | `backup-and-restore.md:68` | **Unverified** | Manual only; no record in the repo that it has been done |
| "Any PR that exceeds any merge-blocking threshold fails CI" | `ci-budgets.md:29` | **Partly confirmed** | Budgets run in CI (`ci.yml:44-45`). Thresholds in the doc differ from the script (QA-19) |
| "Enforced merge-blocking a11y tests" | `docs/ci-budgets.md:23` | **Contradicted** | Playwright a11y tests are not in CI (QA-03) |

---

## 5. Remediation plan

**Rules applied to every item:**
- Database and payroll changes follow `AGENTS.md`: the code must work **before and after** the migration runs, or the migration is applied first. Pushing code never changes the database.
- Migrations are applied by hand with `bun run db:migrate:prod` after `db:migrate:prod:check` (dry run). The owner approves any production migration.
- Effort: S = under a day, M = 1–3 days, L = over 3 days.
- Owner roles: Eng (engineer), QA, Ops, Payroll/HR owner (business decision), CA (chartered accountant, for statutory items).

### Phase 0 — Immediate (this week): money, access and false greens

| # | Finding | Plain-English step | Files likely affected | Effort | Owner | Dependencies | Acceptance criteria | Validation | Rollout / rollback |
|---|---|---|---|---|---|---|---|---|---|
| **R0.1** | PY-01 | Stop two publishes from deleting each other's PDFs. Claim the run before uploading. On failure, don't delete files for a run that is already published. | `src/lib/payroll.server.ts` (publish, `publishStagedPdfs`) | M | Eng | None | Two concurrent publish calls: exactly one succeeds, and every published payslip's PDF exists afterwards | New unit test for `publishStagedPdfs` with a fake that simulates the loser. Integration test (R3.2) | Code-only, no database change. Roll back by reverting the commit |
| **R0.2** | SEC-01 | Require the second sign-in step for HR and Admin on salary, audit-export, statutory-ID and payslip-download functions | `src/lib/mfa.server.ts`, `src/lib/payroll.functions.ts`, `src/lib/bulk-salaries.functions.ts`, `src/lib/employee.functions.ts`, `src/lib/audit-log.functions.ts` | S–M | Eng + Payroll/HR owner (confirm policy first) | Owner confirms the policy | Each listed function rejects a password-only session with a clear message. Existing MFA users unaffected | Unit test per function (rejects aal1, accepts aal2). Playwright check later (R3.1) | Code-only. Roll back by reverting. Before release, tell HR users they may need to re-verify |
| **R0.3** | DB-02 | Remove HR's direct write access to payslip files. Writes go through the server only | New migration to drop three storage policies (`payslips writable/updatable/deletable by hr admin`) | S | Eng | Confirm the publish path uploads with the service role (it does, per `payroll.server.ts:2848`) | HR user cannot upload, overwrite or delete a payslip file directly. Publish still works | Integration test (as HR, storage write is denied). Publish a test run end to end | **Database change.** Before: policies exist, code works. After: code still works because the server uses the service role. Apply the migration first in staging. Rollback: re-create the three policies (SQL is in `0010`) |
| **R0.4** | PY-02 | Stop editing a published payslip's numbers when only the PDF link is missing | New migration updating `prevent_published_payslip_mutation` (0142) | S | Eng | None | When only `pdf_url` is set, any other column change is rejected | Integration test on payslip update | **Database change.** Code works before and after. Apply as a standard migration. Rollback: re-apply the 0142 function body |
| **R0.5** | BE-AL-09 | Allow a morning-leave and an afternoon-leave on the same date | New migration: check `pg_indexes` in production first. Replace `leave_requests_active_day` with one on `(employee_id, date, slot)` | S | Eng + Ops (check production) | Check production indexes | A morning and an afternoon leave on one date both save. Two full-day leaves on one date are still refused | Integration test for both cases. Check the index in production before and after | **Database change.** Before the migration, the app still behaves as today. Apply in staging first. Rollback: re-create the old index (`0003:34-36`) |
| **R0.6** | QA-20 | Make the CI check a required condition for the production deploy | GitHub branch protection (settings). Vercel project settings | S | Ops (owner action) | None | No direct push or merge to `main` without passing checks | Test a deliberately failing PR | Settings-only. Rollback: remove the rule |
| **R0.7** | FE-02 | Start enforcing the content security policy for the theme script (add a nonce or hash). Do not switch to enforcement until a report-only run is clean | `src/server.ts:61-100`, `src/routes/__root.tsx:153` | M | Eng | Look for violations in the browser console over a week | Zero violations in report-only over one week. Then enforce | Browser smoke test (preview tools or Playwright). Check the report-only log | Config only. Roll back by switching back to report-only |
| **R0.8** | SEC-05 | Confirm and enable Supabase's sign-in rate limits and CAPTCHA. Add an IP throttle to the document-link POST | Supabase dashboard (owner). `src/routes/api/public/document-link.ts` | S | Ops + Eng | Dashboard access | Repeated bad sign-in attempts are blocked | Try 10 bad sign-ins from one IP | Dashboard setting; code change is small. Roll back by disabling |
| **R0.9** | DB-04 | Confirm in the Supabase dashboard that sign-up is closed or requires email confirmation. Record the setting in `supabase/config.toml` | Supabase dashboard. `supabase/config.toml` | S | Ops | Dashboard access | Sign-up without an invitation is refused | Try signing up with a pending employee's email | Dashboard + config. No database change |

### Phase 1 — Stability: tests, recovery and CI truth

| # | Finding | Plain-English step | Files likely affected | Effort | Owner | Dependencies | Acceptance criteria | Validation | Rollout / rollback |
|---|---|---|---|---|---|---|---|---|---|
| **R1.1** | PY-01 (follow-up) | Add a concurrency test for publish, so the fix stays fixed | `tests/unit/`, `tests/integration/` | S | QA | R0.1 | Test fails on the old code, passes on the new | Run the test against both versions | Test only |
| **R1.2** | BE-AL-01, BE-AL-06, BE-AL-07, BE-AL-08 | Make check-out, auto-logout, break start and leave approval safe against double clicks and races | `src/lib/worktime.server.ts`, `worktime.functions.ts`, `src/lib/leave-approval.server.ts`, SQL `transition_request` | M | Eng | None | Double-click check-out keeps the first time. Two approvals on the last day leave a balance of zero or more | Behaviour tests with two concurrent calls | Code + one migration for the approval check (R1.4). Roll back by reverting |
| **R1.3** | BE-AL-02, BE-AL-03 | Make comp-off expiry safe: one function, carry-forward recalculated | `src/lib/leave-balance.server.ts` (`:1400, :1477-1500`), new SQL function | M | Eng | Confirm the comp-off policy with HR | Expired credit reduces the current balance and the carry-forward, atomically | Integration test across a year boundary | **Database change.** Code works before the function exists only if the new code is gated. Apply the function, then deploy the code. Rollback: revert the code, leave the function |
| **R1.4** | BE-AL-08 | Check the leave balance inside the approval function, under the existing row lock | `drizzle/migrations/0141...`'s `transition_request` (new migration) | M | Eng + DB reviewer | R1.2 | Two approvals on the last day: one succeeds, the other is refused | Integration test with two concurrent calls | **Database change.** Apply in staging, then production. Rollback: re-apply the 0141 function body |
| **R1.5** | BE-AL-04 | Use net worked time for comp-off minimum hours | `src/lib/leave-balance.server.ts:1136-1150` | S | Eng + HR owner (policy) | Policy decision | A 4h15 session with 45 minutes of break does not qualify under a 4-hour rule | Unit test | Code-only |
| **R3.1** | QA-03 | Run the browser tests and the coverage gate in CI | `.github/workflows/ci.yml` (add a Playwright job and `test:coverage` step) | M | QA | Browser test environment | Pull requests run e2e, a11y and coverage. Failing tests block merge | A deliberately failing PR is blocked | CI-only. Roll back by removing the steps |
| **R3.2** | QA-04 | Add a real-database test for create, calculate, finalize and publish | `tests/integration/` (new file) | L | QA + Eng | R0.1 | Full cycle works against a replayed database. A second publish is refused | CI integration job | Test-only |
| **R3.3** | QA-10, QA-09 | State recovery time and data-loss window. Schedule a monthly job that downloads and decrypts the latest backup and checks it opens | `docs/runbooks/backup-and-restore.md`, `.github/workflows/backup.yml`, `scripts/dr-drill.ts` | M | Ops + Owner (choose the numbers) | Owner decides RPO and RTO | Monthly job passes. Document states the numbers | Run the job once manually. Check the decrypted file opens | CI and docs only. Never restore to production as part of testing |
| **R3.4** | QA-11, QA-12 | Prune old backups and alert if the newest is more than 36 hours old | `.github/workflows/backup.yml` | S | Ops | None | Backups older than the retention period are removed. Stale backups raise an alert | Check the job output | Workflow change. Roll back by reverting |
| **R3.5** | DB-05 | Regenerate database types and fail CI when they drift | `src/integrations/supabase/types.ts`, `.github/workflows/ci.yml` | M | Eng | None | Types include all current columns and tables. CI fails on drift | Run the drift check locally | Code-only |
| **R3.6** | DB-06 | Add indexes on the access-check columns | New migration: indexes on `employees.skip_level_manager_id`, `reporting_manager_id`, `team_id` | S | Eng + DB reviewer | None | Access checks use the indexes (check with `EXPLAIN`) | Compare query plans in staging | **Database change.** Additive, safe before and after. Use `CREATE INDEX CONCURRENTLY` if the migration tool allows it, otherwise a short lock on a small table. Rollback: drop the indexes |
| **R3.7** | DB-01 | Make a fresh database match production for the three read policies | New numbered migration replicating 0065 (if production ran it) or removing the `USING (true)` policies | S | Eng + Ops (check production first) | Check production policies | Fresh and production databases have the same policies | Integration test: a signed-in user cannot read the restricted rows | **Database change.** Check production first. If production already has 0065, this is a no-op. Otherwise apply in staging first. Rollback: re-create the previous policies |
| **R3.8** | QA-01, QA-02, QA-14, QA-16, QA-17, QA-18, SEC-09 | Fix broken and stale documentation | `README.md`, `tests/README.md`, `docs/`, `.github/workflows/cron.yml`, `src/routes/api/public/cron/leave-accrual.ts` | S | Eng | None | No links to missing files. CI description matches `ci.yml` | Link check script over `docs/` | Docs only |
| **R3.9** | QA-19 | Rewrite the budget doc from the script | `docs/ci-budgets.md` | S | Eng | None | Doc numbers match the script | Read both side by side | Docs only |
| **R3.10** | BUD-01, LINT-01 | Make the budget script fail when the build is missing, and find why full `eslint .` hangs | `scripts/check-budgets.ts`, `eslint.config.js` | S | Eng | None | Budget script exits non-zero without a build. `bun run lint` finishes | Run both commands | Code-only |
| **R3.11** | SEC-03, SEC-02, SEC-04 | Make cron fail closed when the secret is missing. Stop cheap database reads on bad requests | `src/lib/cron-auth.ts`, `src/lib/cron-job.server.ts` | S | Eng | None | Missing secret returns 500 with a logged error and never falls back | Unit test | Code-only |
| **R3.12** | QA-15 | Make the external cron heartbeat required in production, and update the ADR | `.env.example`, `src/lib/cron-health.ts`, `docs/adr/0006*` | S | Ops | Heartbeat provider | Missing heartbeat is flagged in production | Check the health page | Config and docs |

### Phase 2 — Payroll correctness (needs owner decisions)

| # | Finding | Plain-English step | Files likely affected | Effort | Owner | Dependencies | Acceptance criteria | Validation | Rollout / rollback |
|---|---|---|---|---|---|---|---|---|---|
| **R2.1** | SEC-01 (central) | Put the second sign-in check in one place for HR and Admin | `src/lib/auth-middleware.ts`, `src/lib/mfa.server.ts` | M | Eng | R0.2 | No HR/Admin function can run on a password-only session | Test every function in the server function list | Code-only |
| **R2.2** | PY-03 | Choose one day count for part-month pay and LOP. Add a test for a 31-day month | `src/lib/payroll.ts:1081-1090, 1178-1190, 1215, 1319-1327` | M | Eng + Payroll owner (decision) | Decision | A day-2 joiner in a 31-day month is paid consistently with February | Unit tests for 28-, 30- and 31-day months | Affects calculated pay. **Payroll change.** Apply only to new runs. Never change published runs. Test against a sample run first. Rollback: revert, and recalculate draft runs only |
| **R2.3** | PY-04 | Show an attention item whenever a statutory deduction is reduced | `src/lib/payroll.ts:584-607` | S | Eng | None | HR sees the warning before finalize | Unit test with low pay | Display only |
| **R2.4** | PY-05 | Use one rounding rule for PF on the payslip and on the ECR | `payroll.ts:1472`, `payroll-reports.functions.ts:300-316` | S | Eng + CA (**needs compliance verification**) | CA confirmation | Payslip and ECR match to the rupee | Compare a sample run | Affects new calculations. Published runs unchanged |
| **R2.5** | PY-06 | Make tax slabs and limits a per-year table, and refuse to calculate for a year with no table | `src/lib/tax.ts`, a new per-year config | L | Eng + CA (**needs compliance verification** of every figure) | CA provides the figures | FY 2026-27 uses its own table. Missing table is refused | Unit tests per year | Config change. Apply to new runs only. Rollback: point to previous table |
| **R2.6** | PY-07 | Warn HR before the declaration cutoff about unverified proofs | `src/lib/tax-payroll.server.ts`, attention items | S | Eng | None | Warning appears before cutoff | Unit test | Display only |
| **R2.7** | PY-08 | Confirm the wage basis for gratuity and encashment, and read it from salary history | `src/lib/fnf.server.ts:344-346,676-677`, `src/lib/fnf.ts` | M | Eng + CA (**needs compliance verification**) | CA decision | Basis is documented and tested | Unit tests against worked examples | Affects new settlements only. Rollback: revert |
| **R2.8** | PY-10 | Block reopening a finalized run until its payment batch is confirmed not paid, or require a second approver | `drizzle/migrations/0145_payroll_reopen_draft.sql:228-236` (new migration) | M | Eng + Payroll owner | Decision | A paid run cannot be reopened | Integration test | **Database change.** Apply in staging first. Rollback: re-apply 0145 body |
| **R2.9** | PY-02 | Compare all payslip columns when linking the PDF (see R0.4) | As R0.4 | — | — | — | — | — | Covered by R0.4 |
| **R2.10** | PY-13 | Lock the run during calculate | `src/lib/payroll.server.ts:1314-1349` | S | Eng | None | Calculate and finalize cannot overlap | Concurrency test | Code-only |

### Phase 3 — UX and polish

| # | Finding | Plain-English step | Files likely affected | Effort | Owner | Dependencies | Acceptance criteria | Validation | Rollout / rollback |
|---|---|---|---|---|---|---|---|---|---|
| **R4.1** | FE-03 | Give every HR and admin screen a shared "couldn't load, try again" state | `src/routes/_authenticated/*.tsx`, `src/components/ui/query-state.tsx` | M | Eng | None | Each screen shows an error and a retry button on failure | Playwright failure test, or preview check | Code-only |
| **R4.2** | FE-01 | Confirm live headers and move caching rules to where Vercel reads them | `public/_headers`, new `vercel.json` or Nitro `routeRules` | S | Eng + Ops | Check live response headers | Static assets have the intended cache headers in production | `curl -I` on production after deploy | Config only |
| **R4.3** | FE-04, FE-08, FE-09, FE-10, FE-11, FE-13 | One shared time and money formatter. Global offline banner. Theme initialised from the page. Notification badge rollback | `src/lib/format.ts`, `src/components/**` | M | Eng | None | Same formatting everywhere. Offline banner shows | Visual check | Code-only |
| **R4.4** | FE-05, FE-06 | Use the shared table and checkbox components on wide screens | `src/components/policies/*`, `src/features/access/*`, `src/components/BulkUploadFlow.tsx` | M | Eng | None | Tables scroll on phones | Preview on a narrow screen | Code-only |
| **R4.5** | FE-12, QA-23 | Split the largest files, behaviour tests first | `payroll.server.ts`, `approvals.functions.ts`, `fnf.server.ts`, `DeclarationForm.tsx`, etc. | L | Eng | R3.2 | No file above 1,000 lines without a reason | Tests pass before and after each split | Refactor only; no behaviour change |
| **R4.6** | QA-06 | Replace the most fragile source-text tests with behaviour tests, starting with money and approvals | `tests/unit/wp9-remediation.test.ts` and others | L | QA | None | Money and approval tests check behaviour | Tests fail when the behaviour breaks | Test-only |
| **R4.7** | QA-22 | Cap `any` warnings in CI and ratchet down, starting with payroll | `eslint.config.js`, `.github/workflows/ci.yml`, `src/lib/payroll.server.ts` | M | Eng | None | CI fails when warnings rise | Run lint | Config |
| **R4.8** | QA-24, QA-25, QA-26 | Share duplicated helpers. Document dependency overrides. Add CI permissions | `package.json`, `.github/workflows/ci.yml`, `src/lib/**` | S | Eng | None | Single helper; overrides explained; permissions set | Unit and lint pass | Code-only |

### Phase 4 — Long term

| # | Finding | Plain-English step | Files likely affected | Effort | Owner | Dependencies | Acceptance criteria | Validation | Rollout / rollback |
|---|---|---|---|---|---|---|---|---|---|
| **R5.1** | DB-07, DB-08 | Revoke browser access to helper and cron-token tables. Add a test that lists what the browser role may run | New migration(s), `tests/integration/` | M | Eng + DB reviewer | R3.6 | Browser role can run only what it needs | Integration test lists grants | **Database change.** Check each browser call first. Apply in staging. Rollback: re-grant |
| **R5.2** | DB-09 | Add a non-negative check on salary columns. Decide on net pay separately | New migration | S | Eng | Check existing data | No negative base salary can be saved | Integration test | **Database change.** Check existing rows before adding. Rollback: drop check |
| **R5.3** | DB-10 | Change history foreign keys from cascade to restrict | New migrations | M | Eng + DB reviewer | None | Deleting an employee with history is refused | Integration test | **Database change.** Apply in staging. Rollback: re-create cascades |
| **R5.4** | DB-12, DB-13, DB-11 | Document migration ordering and clean up the runner comment | `drizzle/README` or docs, `scripts/migrate-supabase.ts` | S | Eng | None | Ordering is documented | Read-through | Docs |
| **R5.5** | QA-21 | Write the migration runbook: dry run, snapshot, forward-fix, and "works before and after" | `docs/runbooks/migrations.md` (new) | S | Eng + Ops | None | Runbook exists and is linked from `AGENTS.md` | Review | Docs |
| **R5.6** | BE-AL-05, BE-AL-15, BE-AL-17, BE-AL-20 | Decide the product rules (night shift, leaver accrual, overtime fractions, last HR Admin's leave) and document them | Docs, `src/lib/worktime.ts`, `src/lib/leave-balance.server.ts` | M | Owner + Eng | Owner decisions | Each rule written down and tested | Tests per rule | Behaviour change: apply to new data only |
| **R5.7** | BE-AL-10, BE-AL-11, BE-AL-12, BE-AL-13 | Make leave submission, attendance override, and withdrawal single database transactions | New SQL functions, `src/lib/approvals.functions.ts`, `attendance-correction.server.ts` | L | Eng + DB reviewer | R1.4 | Each flow is all-or-nothing | Integration test with forced failure midway | **Database change.** Apply the function, then the code path, staged. Rollback: revert code, keep the function |
| **R5.8** | QA-05 | Add one real-database journey each for leave approval and payroll publish | `tests/e2e/`, real-database harness | L | QA | R3.1, R3.2 | Both journeys change real data and check it | CI run | Test-only |
| **R5.9** | QA-07 | Log random seeds in property tests | `tests/unit/*.test.ts` | S | QA | None | Seeds visible in CI output | Run CI | Test-only |

---

## 6. Open questions and assumptions

| # | Question or assumption | Why it matters | Could it change conclusions? |
|---|---|---|---|
| Q1 | **Does company policy require two-step sign-in for every HR and Admin action?** | Decides whether SEC-01 is High (policy requires it) or Medium (only on sensitive pages) | Yes: severity of SEC-01 |
| Q2 | **Has production run migration `0065`?** (DB-01) | If not, three read policies expose company profile and holidays to any signed-in user | Yes: DB-01 becomes High if not run |
| Q3 | **Is hosted Supabase sign-up closed or email-confirmed?** (DB-04) | Account takeover risk | Yes: DB-04 becomes High if open |
| Q4 | **Is the production `pg_indexes` list showing the old leave index?** (BE-AL-09) | If already fixed by hand, this drops to nothing | Yes: BE-AL-09 |
| Q5 | **Does production have `leave_requests_active_day` still in place?** | Same as Q4 | Same |
| Q6 | **What recovery time and data-loss window does the company accept?** (QA-10) | The plan needs the numbers before any testing target can be set | No change in findings, only in targets |
| Q7 | **Is the part-month pay rule a fixed 30-day divisor or a calendar-day divisor?** (PY-03) | Decides the fix | No change in findings, only in fix |
| Q8 | **Are production Vercel headers applied?** (FE-01, SEC-06) | Could make the finding disappear or grow | Possibly |
| Q9 | **Are Supabase authentication rate limits and CAPTCHA enabled?** (SEC-05) | Could reduce severity | Possibly |
| Q10 | **Is branch protection on `main` requiring CI?** (QA-20) | Decides whether broken code can reach production | Possibly |
| Q11 | **Why does full `eslint .` hang?** (LINT-01) | Lint results beyond the scoped run are unknown | No |
| Q12 | **Statutory figures** (PF, ESI, PT, TDS, surcharge, cess, gratuity, encashment, OT). Every figure is marked **needs compliance verification**. | Rates change each year. The CA must confirm the current figures before any payroll change | Yes, for any payroll number |
| Q13 | **Live database state** for grants, indexes and policies is inferred from migrations. Migrations are the source of truth only if they were all applied in order. | Anything marked UNVERIFIED | Possibly |
| Q14 | **Tests not run here:** the integration and perf tests that need a real database, and all Playwright tests. | Not verified | No, but CI results would confirm |

**Assumptions I made**
- Migrations were applied in numerical order to production, except where `scripts/migrate-supabase.ts` skips a file.
- The `.env.example` names are the real configuration names. I did not read any `.env` file with values.
- Review severities were set by me after verification. Where I changed an agent's severity, the change is noted in the table.
