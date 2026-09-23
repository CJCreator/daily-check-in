# Attendance & Payroll app: consolidated audit findings and remediation plan

Audit date: 2026-09-21. Source: six audit rounds, 104 finding IDs (F1–F104). This file supersedes the per-round files in `.scratch/full-audit/` (`findings.md`, `findings-round2.md` … `findings-round6.md`), which hold the original evidence and screenshots (`evidence/`).

**Revision 3 (2026-09-21):** the owner added decision D13: HR must be able to upload the company logo in Settings. This adds finding F104 and proposal P11, and changes the logo handling in F52 and F53. Revision 2 text follows.

**Revision 2 (2026-09-21):** the owner accepted the recommended default for all twelve decisions (D1–D12, section 2). Nothing is waiting on the owner for implementation; the only open approvals are the proposed `CONTEXT.md`/ADR wording changes P1–P11 in section 2.1, which the agent must not apply itself.

---

## 🚦 Completion status (last updated: 2026-09-23, session 5)

### Quality gates (must stay green)

| Check | Status |
| --- | --- |
| `tsc --noEmit` | ✅ 0 errors (also fixed a pre-existing `worktime.functions.ts` widened-literal-type error found this session) |
| `bun run test` (unit + integration + perf) | ✅ 292 pass, 3 skip, 0 fail |
| `eslint .` | ✅ 0 errors |
| `vite build` | ✅ built in ~2 s |

Not yet applied/checked against the local Supabase stack this or any prior session — no Docker/Supabase CLI available in this environment. Every `[live]` acceptance criterion below is still unverified; unit-level regression tests were added instead where the fix is pure logic.

### Work packages

| WP | Title | Status | Notes |
| --- | --- | --- | --- |
| **WP0** | Foundations | ✅ **COMPLETE** | F68 F69 F70 F31 F14 F8 F9 F10 F99 — CI workflow, prettier, lint, migration apply test, seed fixes, env hardening. Committed. |
| **WP1** | Leave request and approval pipeline | ✅ **COMPLETE** | F87 F88 F89 F90 F43 F44 F42 F98 F28 F91 F92 F97 F37 F39 F102 — all logic, UI, tests implemented. Committed (`cbdb40f`). |
| **WP2** | Payroll correctness and lifecycle | ✅ **COMPLETE at code+test level** | F33 F34 F2 F1 F6 F36 F65 F24 F35 F23 F41 done at code+test level. F22 and the [live] end-to-end acceptance checks in appendix A are the only pieces not done/verified — F22 (freshness vs. `rule_snapshot`/leave-rule changes) was not explicitly in this session's scope and remains 🔶. F50 is fully done (balance-as-of-period-end finished this session; transactionality/duplicate-overrides were already done). See finding table below. Committed (`f0965a8`, `035d80a`, `4d29f6c`, `1ebd692`). |
| **WP3** | Access control and security | ✅ **COMPLETE at code+test level** | All 14 findings addressed at code level; D6 multi-role UI and F18's column-grant revoke (the two items explicitly scoped for this session) are both done. Every RLS/trigger/policy/grant change still needs [live] verification. See finding table below. Committed (`0d9a057`, `18fe353`; WP3's original findings were committed in prior sessions per `af5b7e5`/`eca31d1`). |
| **WP4** | Leave engine (balances, accrual, comp-off, holidays) | ✅ **COMPLETE at code+test level** | F15 F16 F29 F40 done in a prior session. **This session:** F59 — `leave_rules.policy_warning_threshold` now read via a new `policyWarningThresholdsQuery`; both `/approvals` and the Home `ApprovalInbox` show an advisory-only "Nth WFH day this month (limit N)" chip, never blocking. Pure helpers (`countMonthlyCodeRequests`, `policyWarningAdvisory`, `computeLeaveThresholdWarning`) in `src/lib/approval.ts`, unit tested. [live] verification of every WP4 acceptance criterion (rollover, accrual idempotency, comp-off dedup, optional-holiday approval flow, the advisory chip in a live approver session) is still outstanding. |
| **WP5** | Exit, F&F settlement and alumni | ✅ **COMPLETE at code+test level** | All 10 findings addressed at code level this session. F55: new `AlumniVault` component renders at `/home` for a `settled_and_archived` employee (settlement summary, three PDF downloads, payslip list, expired-window state) instead of the work cockpit. F56: `verifyHrOrSelf` now also requires `settlement.status === 'settled'` and `isAlumniAccessActive` for a non-HR caller. F21/D9: migration 0042 applies the alumni window in the `payslips` RLS policy and `can_access_payslip_file` directly (not just `getMyFnfSettlement`). F57/F94: migration 0042 makes `has_role()` deny an inactive/archived employee's roles; both offboarding paths (`offboardEmployee` and `finalizeAndSettleFnfCore`) now ban the auth user via `auth.admin.updateUserById`. F95: migration 0042 adds `can_edit_work_session`/`can_edit_work_break` gates to `work_sessions`/`work_breaks` INSERT/UPDATE policies. F46: `calculateFnfDraft`'s body is factored into an exported `calculateFnfDraftCore(db, settlementId)`; `finalizeAndSettleFnfCore` now calls it to recompute from current inputs and refuses to finalize if the result disagrees with the stored draft (unit tested with a real recompute-and-compare scenario, not just a mock). F25/D1: exit-month pay now goes through `computePayslip` with real attendance and the shared code-treatment map, replacing the old flat `min(standardDays, day-of-LWD)/standardDays` fraction. F38: leave encashment now sums only the exit year's `leave_balances` row per code (composite key, F15) instead of every row ever, matching the finding's own worked example (7 days, not 13). F54: `/employees/offboarding` is HR-only in `canReachPath` (a manager keeps `/onboard`, per D4); the route itself redirects a non-HR visitor to `/home` instead of showing a dead page. **Not done:** the two-lifecycle unification the F57 resolution also asks for (making the People-page quick "Offboard" go through the same `offboarding_status`/settlement pipeline as the F&F flow) — the has_role/ban fixes close the access hole either way, but the data-model duplication remains. Every RLS/trigger change in migration 0042 and the PDF/vault UI need [live] verification (Appendix A, unavailable in every session so far). |
| **WP6** | Data integrity and operations | 🔶 **PARTIAL** | F67 done in an earlier part of this session (see WP9 row). **F20 done this session:** `holidays.tsx`'s bulk-import now calls `sheet_to_json` with `{ raw: false, dateNF: "yyyy-mm-dd" }` (matching `bulk-upload.ts`), fixing the off-by-one-day-in-IST bug; row-mapping pulled into a unit-tested pure `parseHolidayImportRow` (`src/lib/holidays-import.ts`). **Not started:** F19 (backup script pagination/table coverage/restore), F30 (PDF writer can't render non-ASCII — needs a Unicode-capable font or a different PDF library), F47 (work-clock hardening: server-authoritative time, overnight shifts, week-off-aware reminders), F48 (department heuristics keyed on demo names — needs a `teams.department` schema column plus an HR editing UI, and feeding leave/week-off/holiday data into `buildDailyHoursDashboard` so "not checked in" excludes them), F51 (notification error handling/debounce), F61 (unify the three check-in code paths into one server function — same root cause as F17's still-open item), F62 (`TodayStatus` roster doesn't filter join/exit/week-off/holiday). These were deliberately left for a follow-up session: F47/F61 touch the live attendance/work-session code paths and need [live] verification to change safely; F48 needs a schema decision; F30 needs a library/approach decision. |
| **WP7** | Responsiveness | 🔶 **PARTIAL (P1 done)** | **F71 done this session:** the header nav's `lg:hidden`/`hidden lg:flex` breakpoint (1024px) overflowed HR's 13-item nav up to ~1366px; both now use `min-[1400px]:` so the drawer covers every width the audit measured as broken, and nav labels/dropdown triggers got `whitespace-nowrap`. **F72 partially done:** the brand wordmark now hides below `sm` (was already true for the shift chip/profile block, now also true for "Attendance & Payroll" text itself, tightened further under `min-[360px]`), the header's right-hand button group is `shrink-0`, and `DataTableFrame` (already wrapping employees/offboarding/requests/codes/holidays/chains/onboard/settings/my-payslips tables in `overflow-x-auto`) is now also a focusable labelled `region` (`tabIndex=0`, `role="region"`, `aria-label`) so keyboard users can reach clipped columns — the `/approvals` card-list overflow at 320px (no table, no fixed-width elements found by static inspection) needs a live viewport check to isolate, not done. **F73/F74/F75/F76/F78 not started** (F76's `text-[9px]`/`text-[10px]` grep and F78's reduced-motion/200%-font-size checks still pending; F74's tap-to-open-drawer on Report and F75's remaining sub-44px audit weren't in this session's P1 scope). **F77 done:** the drawer now has `id`/`role="dialog"`/`aria-modal`, `aria-expanded`/`aria-controls` on the toggle, focus moves to the first link on open, and Escape closes it and returns focus to the toggle. Regression tests added in `tests/unit/a11y-focus-and-touch-targets.test.ts` (breakpoint strings, drawer semantics, DataTableFrame region). Every `[live]` viewport/overflow measurement in F71-F78's acceptance criteria is still unverified — no Docker/Supabase/browser available in this environment. |
| **WP8** | Accessibility | 🔶 **PARTIAL (P1 done)** | **F79:** re-audited `/work-hours`, `/holidays`, `/chains`, `/salary-rules` — all controls the finding named already carry `aria-label`s from an earlier session, except the per-employee custom-shift-time inputs on `/work-hours`, which shared one generic label across all rows; `EmployeeShiftEditor` now takes the employee's name and produces a unique `aria-label` per row (start/end/save), closing the one gap found. **F80 done:** added a dedicated `--destructive-text`/`--color-destructive-text` token (darker red in light mode, lighter in dark mode) so danger-intent text on a tint background no longer shares the solid destructive button's background colour — `StatusChip`'s `danger` intent and every plain (non-button) `text-destructive` usage repo-wide now use it; light-mode `text-amber-700`/`text-amber-600`/`text-emerald-600` (all measured failing) bulk-replaced with the `-800` shades already used by `StatusChip`, and the Approve button's `bg-emerald-600`/`hover:bg-emerald-700` darkened to `bg-emerald-700`/`hover:bg-emerald-800`; `--muted-foreground` (light) darkened from L=0.52 to L=0.46. No `indigo-*`/`green-6xx` classes remain in `src` (already migrated in an earlier session). Regression tests assert the token wiring and that the failing raw classes are gone. **F81/F82/F83/F100 not started** (Mark/Report grid semantics, `aria-controls` tab-panel wiring, locked-day dialog buttons) — out of this session's P1-only scope. Every axe/contrast `[live]` acceptance check is still unverified — no browser available in this environment. |
| **WP9** | UI truthfulness, conventions and documentation drift | ⏳ **PENDING** | F84 F85 F12 F13 F32 F49 F52 F53 F60 F63 F64 F101 F104 — **F85 done this session** (`auth.tsx` now navigates to `/home` after sign-in/sign-up, matching `set-password.tsx`/`index.tsx`, which already did). **F32 done this session**: gratuity eligibility now uses `computeCompletedYears`'s unrounded `completedYears` against `gratuity_min_years` (D11 — 4y7m is *not* eligible), the amount uses the Gratuity-Act-rounded `roundedYears`; the idle-timeout timer in `AppShell.tsx` now shares last-activity across tabs via `BroadcastChannel` + a `localStorage` fallback, so an idle second tab no longer force-signs-out an active one. **F67 done alongside it** (same root cause, same files): `addDaysIso` added to `src/lib/timezone.ts`; every `.toISOString().slice(0, 10)` "today"/"+N days" derivation outside the already-UTC-safe `payroll.functions.ts` period-date loop now goes through `getTodayInIst`/`addDaysIso`/local-calendar-field formatting (`HrWorkHoursDashboard.tsx` date stepper, offboarding's resignation/LWD defaults, the holidays bulk-import date parser, `bulk-onboarding.functions.ts`'s CSV date parser). Unit tests added for both. Rest of WP9 not started. |

### WP2 finding-level detail

| Finding | Severity | Description | Status |
| --- | --- | --- | --- |
| F33 | P0 | `calculatePayrollRun` never sets `calculated_at` → finalize always blocked | ✅ Set after payslips are durably written. Unit-testable only indirectly (needs [live] to confirm the calculate→finalize→publish chain end to end). |
| F34 | P0 | Recalculation freezes statutory deductions (PF/ESI/PT carried from first run) | ✅ `payslips.manual_deductions` now marks *which* fields HR explicitly overrode; recalculation only re-passes those, recomputing the rest. `setPayslipDeduction` writes the marker. Needs [live]/real-DB test to confirm end to end. |
| F2  | P0 | February and 31-day months underpay (proration against `standard_days` not calendar length) | ✅ `computePayslip` takes `fullPeriod`; `calculatePayrollRun` passes it (`start === period_start && effectiveEnd === period_end`). Unit tests added for 28/29/30/31-day full months and mid-period join/exit. |
| F36 | P1 | Runs can be created/finalized/published for future months | ✅ `createPayrollRun` and `finalizePayrollRun` refuse unless `period_end < today` (IST); publish is gated transitively via finalize. No test yet (needs a frozen-clock unit test per the finding's acceptance). |
| F65 | P3 | Month picker defaults to current month with no max | ✅ `previousMonthKey()` added to `src/lib/month.ts`; picker defaults to it and sets `max`. Unit test added. |
| F35 | P0 | No pagination — PostgREST 1 000-row cap truncates payroll attendance | ✅ Shared `fetchAll` extracted into a plain, environment-agnostic `src/lib/fetch-all.ts` (server-only `fetch-all.server.ts` now re-exports it) so client code can page too. Used for: the payroll attendance-entries query (calculate + finalize's fingerprint check, done in a prior session), the new F50 approved-CL-requests query, `monthEntriesQuery`/`dayEntriesQuery` (Report/Mark), `scopedRequestsQuery`, `payslipRunEmployeeKeysQuery` (all in `src/lib/data.ts`), and `scripts/backup-db.ts` (F19). Unit test for the helper itself (`tests/unit/fetch-all.test.ts`) predates this session; a real-DB test seeding >1,000 rows per query is still [live]-only. |
| F22 | P2 | Freshness check misses deleted entries and non-attendance changes | 🔶 `computeInputFingerprint` (sha256 over attendance entries + employee salary/statutory/join/exit fields + holiday calendar) stored as `input_hash` at calculate time, rechecked at finalize — catches deletions and salary/join/exit/holiday changes, not just `updated_at` bumps. Does **not** cover `rule_snapshot`/leave-rule changes (F23 territory) or deduction-override edits (treated as intentional, not staleness). Needs a real-DB test proving a deleted entry blocks finalize. |
| F24 | P2 | No DB constraint prevents duplicate/overlapping runs | ✅ Schema was already in migration 0035; `createPayrollRun` now translates the constraint violation (`23P01`/`23505`) into the existing friendly message instead of leaking a Postgres error. |
| F1  | P0 | Hard-coded code categories ignore configured `payroll_treatment` | ✅ `calculatePayrollRun` loads `attendance_codes.payroll_treatment`/`day_weight`, builds a `CodeTreatmentMap`, backfills unrecognized treatments to `unpaid_loss_of_pay` (D2) and returns them as `itemsRequiringAttention` (also persisted on the run row) — **but the run detail UI does not yet surface this list to HR**. `computePayslip`'s absent-day formula fixed to exclude unpaid-marked days from the payable weight (root cause of the "20P+10 unpaid ⇒ still full pay" bug). 6 new unit tests, one per treatment plus the exact repro and a rename-safety check. |
| F6  | P1 | Net pay can go negative; negative deductions accepted | ✅ `setPayslipDeduction` rejects negative amounts and totals exceeding gross server-side; `computePayslip` clamps total deductions to gross as defence in depth. Unit test added. |
| F50 | P2 | Leave balance uses wrong period; payslip delete+insert not transactional; duplicate overrides | ✅ Payslip write changed from delete-then-insert to an upsert keyed on `(payroll_run_id, employee_id)` plus a targeted delete of only out-of-scope rows (a failed insert can no longer wipe a run's payslips); the `missing_salary` override path now upserts on the existing unique index instead of a bare insert that could 500 on a repeat click (both done in a prior session). **This session:** CL balance is now computed from approved `leave_requests` dated `<= period_end` (paginated with `fetchAll`) instead of `leave_balances.used_days` (a whole-year running aggregate that included leave approved for a later month). The prior-usage/available-balance arithmetic was extracted into a pure `computeAvailableLeaveBalance` helper in `src/lib/payroll.ts`, unit tested (2 new tests). The date-scoped query itself is [live]-only to verify end to end. |
| F23 | P2 | `rule_snapshot` missing leave rules, treatments, week-off, company profile | ✅ `createPayrollRun` now additionally captures, at run creation: `codeTreatments` (attendance_codes payroll_treatment/day_weight per code, D2 backfill), `leaveRules` (per-code/team leave_rules), and `companyProfile` (the company_profile fields the payslip PDF renders). `publishPayrollRun` now renders from `run.rule_snapshot.companyProfile` instead of a live read, so a Settings edit after a run is created no longer changes that run's payslips (runs predating this field fall back to the live profile). Three pure `build*Snapshot` mapper functions in `src/lib/payroll.ts`, unit tested (4 new tests covering mapping, D2 backfill, key completeness, frozen-at-creation). **Not wired in:** `calculatePayrollRun`'s live math still reads `attendance_codes` directly rather than the snapshot (kept deliberately so HR can fix a miscategorized code before finalize) — only the *recording* and the publish-time company-profile read use the snapshot. The [live] "old label survives finalize+publish" end-to-end check is unverified. |
| F41 | P1 | Team override copies org values; custom week-off not saveable; writes from browser | ✅ Every `salary_rules` write now goes through new HR-checked, range-validated server functions (`src/lib/salary-rules.functions.ts`): `saveSalaryRule`, `addTeamSalaryRuleOverride` (inserts only `{ team_id }`, nulls everywhere — Sparse Rule Inheritance, not a copy of org values), `removeTeamSalaryRuleOverride`. `validateSalaryRulePayload` range-checks every numeric field (rates 0-100, non-negative amounts, standard days 1-31), not just the four the old browser-side check covered. D12: added a "Custom" week-off option with a weekday multi-select writing `custom_week_off_days`. Also fixed `src/lib/data.ts`'s `salaryRulesQuery`, which silently dropped pf/esi rates, `week_off_pattern` and `custom_week_off_days` from every read and coerced NULL team-row columns to `0` via `Number(null)`, defeating sparse inheritance's `??` fallback. 9 new unit tests for `validateSalaryRulePayload`. The RLS policy on `salary_rules` already restricts writes to `hr_admin` at the row level, so this closes validation/sparse-inheritance gaps rather than a privilege hole. [live] end-to-end UI verification (add override → inherited placeholders → org change propagates) is outstanding. |

**WP2 status:** complete at code+test level except F22 (not in this session's explicit scope — freshness check still doesn't cover `rule_snapshot`/leave-rule changes) and every `[live]` acceptance check in appendix A, which needs Docker + Supabase CLI (unavailable in every session so far). Proceed to WP4 next (or close out F22 first if picking WP2 back up).

### WP3 finding-level detail

| Finding | Severity | Description | Status |
| --- | --- | --- | --- |
| F17 | P0 | Employee can self-punch any code (incl. approval-required leave codes) as approved | ✅ `punchAttendance` now checks `attendance_codes.self_punchable`/`requires_approval`; Mark's brush toolbar only offers self-punchable-or-approval-required codes and its direct-upsert path refuses non-self-punchable codes client-side too. **DB-level defence in depth added**: new `self_punchable` column (backfilled true for P/WFH/OD) plus a `BEFORE INSERT/UPDATE` trigger on `attendance_entries` (migration 0036) refusing a non-privileged caller's direct write of a code that requires approval or isn't self-punchable. Needs [live] verification that the trigger's exact HTTP status matches the finding's "403" expectation and doesn't break legitimate manager/HR override paths (those write via the service-role client, which the trigger exempts via `auth.uid() IS NULL`). F61 (unifying check-in into one server function across Home/Mark/WorkClock) is **not done** — out of scope this pass. |
| F3  | P0 | `getCompanyProfile` requires only login, returns CIN/GSTIN/PAN to any employee | ✅ Added `requireHr(context)`. Only caller is the HR-only Settings screen, so no UI regression expected. Needs [live] confirmation an employee call now errors. |
| F4  | P1 | Redirect-sanitizer origin-mismatch throw lives inside its own `catch{}` and is swallowed; no-APP_URL/no-host-header lets any origin through; a literal `Host: localhost` header bypasses the check | ✅ Throw moved outside the `try`; production mode now fails closed without `APP_URL`; the `localhost`-always-passes special case removed; a call with neither `APP_URL` nor a host header is now refused outright (previously silently passed). 6 new unit tests. **Caveat:** none of the three callers (`onboarding.functions.ts`, `employee.functions.ts`, `bulk-onboarding.functions.ts`) pass a host header — they rely entirely on `APP_URL` being configured, which `.env.example` already documents but which is now a hard requirement for onboarding/invite links to work at all, in every environment. |
| F5  | P1 | `recordAuditLog` never checks `{error}` from a failed insert (only catches thrown errors, which Supabase doesn't throw); `logPiiAccess` was a dead in-memory buffer nothing called | ✅ `recordAuditLog` now checks and logs `error`, with an optional `{critical: true}` that rethrows for a caller that must fail its own request on a lost audit trail. In-memory PII buffer deleted. `listBaseSalaries` now writes an audit row (statutory PII read); `listStatutoryDetails` already did. **Not done:** payslip reads by HR are not yet audit-logged (need to find/instrument that read path). 4 new unit tests. |
| F58 | P2 | `is_admin()` (`hr_admin OR manager`) still gates `work_shift_settings` writes and the migration-0033 `teams` read policy | ✅ Migration 0036: both policies now use `has_role(hr_admin)` directly. (Every other historical `is_admin()` policy — teams/employees/chains ALL policies — was already replaced by migrations 0007/0016; confirmed by reading every migration that touches it.) Needs [live] verification a manager's `work_shift_settings` PATCH now 403s. |
| F11 | P2 | The 0033 `teams` read policy's "member visible" branch never actually checks the *viewer* can see that member — any signed-in employee can read every non-empty team; an empty team is invisible to the manager who manages it | ✅ Same migration 0036: rewrote the policy to (a) scope the member branch through `can_view_employee(e.id)`, closing what was actually a broader leak than the finding's headline (not just is_admin/empty-team, but *any* employee reading *any* populated team), and (b) add an explicit `manager_teams` branch so a manager sees a team they manage even with zero members. No recursion risk: `can_view_employee`/`can_manage_team` are `SECURITY DEFINER`, so they don't re-trigger `teams`'/`employees`' own RLS. Needs [live] verification, including the empty-team case. |
| F66 | P3 | `getFnfSettings`, `listClearanceCatalog`, `listLeaveRules` require only login while sibling writes are HR-only | ✅ Added `requireHr` to all three. Each is only called from an HR-only screen (Settings, Offboarding), so no UI regression expected. |
| F7  | P2 | No CSP/X-Frame-Options/HSTS/Referrer-Policy/X-Content-Type-Options anywhere | 🔶 Added in `src/server.ts` (wraps every response through the Worker fetch handler): X-Content-Type-Options, X-Frame-Options: DENY, Referrer-Policy, HSTS enforced immediately; CSP shipped as **report-only** (script-src still needs `'unsafe-inline'` for the inline theme script in `__root.tsx` — enforcing it needs a nonce plumbed through SSR, not done). `img-src`/`connect-src` include the Supabase origin read from `SUPABASE_URL`. Needs [live]: confirm headers appear via `curl -I`, no CSP violations in report-only mode, iframe embedding blocked by X-Frame-Options. |
| F18 | P1 | `authenticated` role has column-level UPDATE grants letting a manager write `is_pf_eligible`, `team_id`, `reporting_manager_id`, `skip_level_manager_id`, statutory flags, etc. directly; `employees.tsx` writes `teams`/`team_id` from the browser | ✅ The two concrete browser writes the finding names are fixed: `employees.tsx`'s `setTeamLead`/`assignTeam` now call new HR-checked, audited server functions (`setTeamLead`, `assignTeam` in `employee.functions.ts`) instead of writing `teams`/`employees` directly; `onboardUser` and the bulk-onboard commit path now sanitize the reporting chain server-side (`sanitizeChainForScope`) so a manager can only set themselves as reporting manager, never a skip-level manager or HR contact. **This session:** new migration `0038_revoke_employee_sensitive_columns.sql` does the column-level `REVOKE`/re-`GRANT` on `authenticated` for `is_pf_eligible`/`pf_capped`/`is_esi_eligible`/`exit_date`/`last_working_day`/`offboarding_status`/`active`/`status`/`email` (table-level UPDATE revoked, re-granted only for the columns a non-HR user may still legitimately write directly: name, team_id, join_date, first_login_at, phone_number, employee_code, reporting_manager_id, skip_level_manager_id, hr_contact_id, resignation_date, notice_period_days, exit_reason, shift_start_time, shift_end_time). An integration test parses the migration and asserts none of the nine blocked columns appear in the re-granted list. `setReportingChain`/`setStatutoryFlags` as *separate* dedicated functions still weren't built — `saveEmployee` already covers that ground HR-only. **[live]-only:** confirming a manager's direct PATCH of the nine columns now 403s, and that HR/`saveEmployee` (service-role, unaffected by the grant) still works. |
| F93 | P1 | HR can name any employee (even role `employee`, wrong team) as a team's lead with no validation, audit row or notification; RLS view/edit rights follow `teams.lead_employee_id` alone; multi-role not creatable in UI | ✅ The new `setTeamLead` server function requires HR, requires the candidate to be an active member of the team, enforces one team per lead (clears any other team they led), grants the `team_lead` role additively (without touching other roles — D6-friendly) and writes an audit row + notification. Migration 0037: `can_view_employee` now also requires the `team_lead` role, not just the `lead_employee_id` pointer, and a `BEFORE UPDATE` trigger on `teams` refuses any non-HR, non-service-role change to `lead_employee_id` (closing the "teams updatable by their manager" policy's unrestricted-column gap). **This session:** multi-role UI — see D6 row below (same fix). |
| D6 (multi-role UI) | P1 | `setEmployeeRole` deleted every role and inserted exactly one; no People-screen control to assign multiple roles directly | ✅ New `addEmployeeRole`/`removeEmployeeRole` server functions (`src/lib/employee.functions.ts`, HR-only, idempotent, audited) replace the single-select role dropdown in `employees.tsx` with a checkbox per role (`ASSIGNEE_ROLES`), each independently toggled. `removeEmployeeRole`'s two guardrails (must keep >=1 role; cannot demote the last active HR Admin) are factored into a pure `assertRoleRemovable` helper, unit tested (5 new tests, including "Manager + Team Lead loses one, keeps the other"). `setEmployeeRole` (single-role-replace) is left in the codebase, unused by the UI now, in case another caller needs it. **[live]-only:** a Manager + Team Lead person actually seeing both capabilities in the running app. |
| F26 | P2 | `overrideAttendanceEntry`/batch: no date-format validation, future dates accepted, code existence unchecked, an approver can edit their own past attendance | ✅ New shared module `attendance-override-validation.server.ts` (`assertValidOverrideDate`, `assertUsableOverrideCode`, `assertNotSelfEditingPastDay`) wired into both override functions. Mark's own past-day lock no longer has an approver/HR bypass (was letting an approver unlock editing *their own* past day on the self-service screen). 13 new unit tests for the validators. |
| F45 | P2 | `batchOverrideAttendanceEntries` only supersedes a leave request if the client sends its id; no join/exit/archived-employee validation on the admin-client write path | ✅ Batch path now looks up linked/active leave requests server-side per (employee, date) when the client omits `leaveRequestId`, same as the single-entry function; every entry's employee is checked against `assertEmployeeEditableOnDate` (join date, last working day/exit date, settled-and-archived) and every referenced code against `assertUsableOverrideCode`. |
| F96 | P2 | An approver's attendance correction leaves `created_by` empty, writes no audit row, sends no employee notification | ✅ Both override functions set `created_by`; both write an `audit_logs` row (`override_attendance_entry` / `batch_override_attendance_entries`) and notify the affected employee(s) — one notification per employee for the batch path, not one per cell. |
| F27 | P2 | No forgot/reset-password flow; password complexity only enforced in the browser; `resendInvitation` can't help a locked-out active employee; `mark_first_login` errors ignored | ✅ "Forgot password?" added to `/auth` (self-service, calls the public `resetPasswordForEmail`, redirect is the page's own origin — never client input); HR/manager "Send Reset Link" added to `EmployeeProfileDialog` for an *active* employee (new `logPasswordResetSent` server function checks scope and audit-logs it, then the client fires the same public reset call); `supabase/config.toml` now sets `[auth] minimum_password_length`/`password_requirements` so a direct `auth.updateUser`/`signUp` call with a weak password is refused server-side, not just by the browser's own check; `set-password.tsx` now checks and logs `mark_first_login`'s result instead of ignoring it. Needs [live]/mail-catcher verification. |

**WP3 status:** complete at code+test level — both items explicitly scoped for this session (D6 multi-role UI, F18's column-grant revoke migration) are done. [Live] verification of every RLS/trigger/policy/grant change in migrations 0036/0037/0038 is still outstanding — needs the local Supabase stack from Appendix A, unavailable in every session so far. Proceed to WP4 (leave engine: balances, accrual, comp-off, holidays) next.

### WP4 finding-level detail

| Finding | Severity | Description | Status |
| --- | --- | --- | --- |
| F15 | P1 | `leave_balances` pooled across codes instead of `(employee_id, code_id, year)` | ✅ Done in a prior session (composite key, fallback removed, D7 backfill). |
| F16 | P1 | Accrual/rollover double-credit; UTC year boundary | ✅ Done in a prior session (idempotent accrual marker, insert-only/additive rollover, IST year). |
| F29 | P2 | Comp-off credit race condition; hard-coded eligible codes | ✅ Done in a prior session (unique credit table, Payroll-Treatment-derived eligibility). |
| F40 | P1 (D5) | Optional-holiday claim auto-approved, no date guard, no quota config | ✅ Done in a prior session (routed through approval chain, past-date/existing-leave guards, configurable quota). |
| F59 | P2 | `policy_warning_threshold` collected and stored but never read | ✅ **This session.** New `policyWarningThresholdsQuery` (`src/lib/data.ts`) reads `leave_rules.code_id/team_id/policy_warning_threshold` (a narrower client-side projection of the same RLS-permitted read `listLeaveRules` already allows, not a new privilege). `countMonthlyCodeRequests`/`policyWarningAdvisory`/`computeLeaveThresholdWarning` (`src/lib/approval.ts`) are pure and unit tested. Wired into both `/approvals` (`approvals.tsx`) and the Home inbox (`ApprovalInbox.tsx`) as an amber advisory chip next to each pending request, titled "Advisory only — this does not block your decision"; never gates the Approve/Reject buttons. [live]: confirming the chip appears for a real approver session at the 3rd WFH/OD request in a month is outstanding. |

**WP4 status:** complete at code+test level. [Live] verification (rollover/accrual against the real cron schedule, comp-off race under real concurrent requests, the optional-holiday approval flow and the F59 advisory chip in a live approver session) is outstanding — needs Appendix A's local stack, unavailable in every session so far. Proceed to WP5 (exit, F&F settlement and alumni) next.

---

## 0. How to use this document (read first)

**Audience:** a coding agent (or engineer) who will fix the app. Each finding has: where it is, what is wrong, how to resolve it, and acceptance criteria you can check.

**Rules for the agent**

1. Work package by package in the order in section 3. Packages depend on each other: WP0 makes verification possible, WP1 and WP2 fix money-affecting defects. Do not skip WP0.
2. `AGENTS.md` applies: this repo syncs to Lovable. Do not rewrite pushed history, do not force-push, keep the branch working, and do not commit or push unless the owner asks. Prefer one small commit per finding when asked to commit.
3. `CONTEXT.md` and the ADRs in `docs/adr/` are the requirements. Where code and docs disagree, fix the code. The thirteen owner decisions in section 2 are settled and override any older wording in a finding. Do not edit `CONTEXT.md` or ADRs yourself: the wording changes the decisions imply are listed in section 2.1 for the owner to approve; implement the behaviour now and leave those files alone.
4. Every fix needs a regression test that fails before the fix and passes after. Unit tests on the in-memory database are **not enough** for anything involving RLS, grants, triggers or server functions with a user session: use the real-database harness from WP0 (F70).
5. Use the live local environment (appendix A) for the acceptance checks marked **[live]**. Never run tests, seeds or migrations against the Supabase project in `.env`; override the URL and keys with the local stack's values.
6. Do not claim a finding fixed until its acceptance criteria pass. If a criterion cannot be checked, say so.

**Severity:** P0 = wrong money, or a security/data control that is broken in normal use. P1 = real defect with a narrower trigger, or a documented feature that does not work. P2 = gap or drift. P3 = hygiene or polish.

**Global checks that must stay green after every change**

- `node node_modules/typescript/bin/tsc --noEmit` (no errors)
- `bun test tests/unit tests/integration tests/perf` (baseline before this audit: 159 pass, 2 skip, 0 fail)
- `node node_modules/vite/bin/vite.js build` succeeds
- After WP0-F8: `node node_modules/eslint/bin/eslint.js .` exits 0
- Note: `npx tsc`, `npx eslint` and `npx vite` resolve to wrong global copies on this machine; call the local binaries as above.

## 1. What is wrong, in one paragraph

Payroll cannot be finalized (F33), recalculation freezes statutory deductions (F34), approved leave never reaches attendance so payroll charges Loss of Pay for it (F87, F88), employees can approve their own attendance codes (F17), any signed-in user can read the company's tax IDs (F3), offboarding does not remove access (F57, F94), the Alumni Vault does not exist (F55), the HR header does not fit on laptop screens (F71), and the repo's own migrations, seed script and end-to-end tests cannot rebuild or exercise a real environment (F68–F70), which is why none of this was caught.

## 2. Owner decisions (settled: recommended defaults accepted on 2026-09-21)

D1–D12 are resolved (recommended defaults accepted) and D13 was stated by the owner later the same day. Implement exactly the answer below. Where a finding in section 4 mentions "decision Dn", it means this answer. If implementation shows an answer cannot work as written, stop and ask; do not improvise.

| ID  | Decision                                                                                               | Answer (accepted)                                                                                                                                                                                                                                                                                                                                                                                                                                 | Applies to         |
| --- | ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------ |
| D1  | Does a full calendar month always pay the full base salary, whatever its length (28/30/31 days)?       | **Yes.** Proration only for a joiner or leaver whose scope within the period is shorter than the period's calendar length.                                                                                                                                                                                                                                                                                                                        | F2, F25            |
| D2  | How do existing attendance codes get a Payroll Treatment?                                              | **Backfill** from the treatments seeded in migration 0018. Codes with no treatment default to `unpaid_loss_of_pay` and are flagged in the payroll run's "items requiring attention" for HR review.                                                                                                                                                                                                                                                | F1                 |
| D3  | Does a leave range skip week-offs and company holidays?                                                | **Yes.** Charge balance and create requests only for working days (per the employee's Week-Off Pattern and the Company Holiday calendar). No "sandwich rule". A range with no working day is refused.                                                                                                                                                                                                                                             | F37                |
| D4  | May managers assign teams, appoint team leads, change statutory flags or the reporting chain?          | **No: follow `CONTEXT.md`.** HR/Admin only for team assignment, lead appointment, statutory flags, exit fields, reporting manager, skip-level manager and HR contact. Managers keep only fields they legitimately own (for example phone number, shift times). Managers may still onboard employees and team leads into teams they manage, but cannot set another person as skip-level manager.                                                   | F18, F53, F58, F93 |
| D5  | Optional holidays: approval and quota?                                                                 | **Approval through the normal chain**; quota is configurable in Leave Rules, default 2 per year; only real claims count toward it.                                                                                                                                                                                                                                                                                                                | F40                |
| D6  | May a user hold several roles?                                                                         | **Yes.** Multi-role assignment in the People screen; the highest rank (`hr_admin > manager > team_lead > employee`) decides navigation; the persona switcher stays.                                                                                                                                                                                                                                                                               | F53, F93           |
| D7  | How to split today's pooled leave balances when the unique key becomes `(employee_id, code_id, year)`? | **Keep each existing row as the balance of the code it is tagged with (`code_id`); create empty rows for the other codes.** Do not reset anyone's balance.                                                                                                                                                                                                                                                                                        | F15                |
| D8  | May employees request leave for past dates?                                                            | **Only within the current open payroll period** (no payslip exists for that employee and date), routed through the normal chain and flagged "past-dated". Refused once a payslip covers the date.                                                                                                                                                                                                                                                 | F97                |
| D9  | Does the 90-day Alumni Vault window cover payslips and certificates?                                   | **Yes**, all vault content (F&F statement, relieving and no-dues certificates, payslips). HR keeps access. The window length stays `fnf_settings.alumni_portal_days`.                                                                                                                                                                                                                                                                             | F21, F56           |
| D10 | Who approves an HR admin's own leave?                                                                  | **Another HR admin** if one exists; with a single HR admin the request is flagged "no eligible approver", is never auto-approved, and the administrator is notified.                                                                                                                                                                                                                                                                              | F92                |
| D11 | Gratuity eligibility: is 4 years 7 months treated as 5 years?                                          | **No.** Eligibility is based on completed service: at least 5 years, or at least 4 years 240 days if HR/legal confirm that rule (make the threshold a setting, default 5.0 years). Rounding up applies to the amount only.                                                                                                                                                                                                                        | F32                |
| D12 | Should "custom" week-off days be configurable in the UI?                                               | **Yes**: a weekday multi-select when the pattern is Custom, stored in `custom_week_off_days`.                                                                                                                                                                                                                                                                                                                                                     | F41, F53           |
| D13 | Can HR upload the company logo themselves in Settings?                                                 | **Yes** (owner statement, 2026-09-21). HR uploads a PNG or JPEG (max 1 MB) in Settings; it appears in the app header, on the sign-in pages and on payslip and exit-document PDFs beside the typographic letterhead; with no logo the current look is unchanged. Only HR can upload or remove it. Scope confirmed by the owner on 2026-09-21: app and PDFs; HR uploads the logo after signing in, and no logo is shipped with the app or the seed. | F104, F52, F53     |

### 2.1 Proposed changes to `CONTEXT.md` and ADRs (for the owner to approve; the agent must not apply them)

The behaviour above is implemented in code first. These wording changes keep the docs true. Each is a proposal only.

| #   | File                                                                                                               | Proposed change                                                                                                                                                                                                                                                                                                | Because  |
| --- | ------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| P1  | `CONTEXT.md` (Payable Days, Week-Off Pattern) and `docs/adr/0002-employee-offboarding-and-mid-period-proration.md` | State that proration applies only when the employee's scope within a period is shorter than that period's calendar length; a full month always pays the full base salary.                                                                                                                                      | D1       |
| P2  | `CONTEXT.md` (Leave Rule) and `docs/adr/0019-generalized-leave-type-allowances-and-earned-comp-off.md`             | Add: leave ranges exclude scheduled week-offs and Company Holidays; balance is charged for working days only. Add: optional-holiday quota is a Leave Rule setting (default 2) and claims follow the approval chain.                                                                                            | D3, D5   |
| P3  | `CONTEXT.md` (Organizational Structure & Role Topology)                                                            | Clarify who may write what: HR/Admin only for membership, lead appointment, statutory flags and the reporting chain; a Team Lead must be a member of the team they lead (one team per lead). Remove the manager team-assignment behaviour described in the `canManageTeam` comment.                            | D4       |
| P4  | `CONTEXT.md` (Role-Based Access Control)                                                                           | Keep "highest-ranked role wins" and the persona switcher; add that multi-role assignment is available to HR in People.                                                                                                                                                                                         | D6       |
| P5  | `CONTEXT.md` (Past Un-Marked Lockout) and `docs/adr/0014-past-attendance-lockout-and-lop.md`                       | Add: an employee may submit past-dated leave only within the current open payroll period, flagged "past-dated"; once a payslip covers the date it is refused.                                                                                                                                                  | D8       |
| P6  | `CONTEXT.md` (Alumni Vault) and `docs/adr/0025-post-exit-alumni-vault-access-governance-and-immutability.md`       | Confirm the 90-day window applies to every vault item, including payslips, and that HR is exempt.                                                                                                                                                                                                              | D9       |
| P7  | `CONTEXT.md` (Approval Chain / Approver Workflows)                                                                 | Add the HR self-leave rule: another HR admin approves; with one HR admin the request is flagged and never auto-approved.                                                                                                                                                                                       | D10      |
| P8  | `docs/adr/0023-exit-calculations-statutory-gratuity-and-leave-encashment.md`                                       | Replace "rounded years decide eligibility" with "completed service decides eligibility (default 5.0 years); rounding affects the amount only"; note the 4y240d option.                                                                                                                                         | D11      |
| P9  | `CONTEXT.md` (Design System, Semantic Intents)                                                                     | Update the documented colour tokens once F80 chooses accessible replacements (the current amber-700 warning ink and emerald-600 success colour fail WCAG AA contrast).                                                                                                                                         | F80      |
| P10 | `CONTEXT.md` (Approval chains)                                                                                     | State the auto-scaffolded chain for a new approval-required code as Team Lead → Manager (two stages), or keep "single-stage" and change the code; the code will follow whichever the owner picks. Default used by the agent: Team Lead → Manager.                                                              | F91, F49 |
| P11 | `CONTEXT.md` (Typographic Letterhead, Settings) and `docs/adr/0017-company-profile-and-payslip-letterhead.md`      | Amend the letterhead definition: the header shows an HR-uploaded logo (PNG/JPEG, up to 1 MB) beside the typographic company block; remove "Avoid: PDF logo block" and the "no image" consequence; state that images are embedded by the zero-dependency PDF writer as JPEG and that no image library is added. | D13      |

D2, D7 and D12 need no doc change (D13 needs P11): `CONTEXT.md` and ADR-0019/0021 already describe Payroll Treatment, per-code balances with a composite key, and custom week-off days.

## 3. Work packages, in execution order

| WP    | Title                                                             | Finding IDs                                                  | Why this order                                              |
| ----- | ----------------------------------------------------------------- | ------------------------------------------------------------ | ----------------------------------------------------------- |
| WP0   | Foundations: reproducible database, real-DB tests, CI, lint, seed | F68 F69 F70 F31 F14 F8 F9 F10 F99                            | Nothing else can be verified without it.                    |
| WP1   | Leave request and approval pipeline                               | F87 F88 F89 F102 F90 F43 F44 F42 F98 F28 F91 F92 F97 F37 F39 | Highest-impact defect; fixes attendance and payroll inputs. |
| WP2   | Payroll correctness and lifecycle                                 | F33 F34 F36 F65 F35 F22 F24 F2 F1 F6 F50 F23 F41             | Wrong money.                                                |
| WP3   | Access control and security                                       | F17 F3 F4 F5 F18 F58 F93 F26 F45 F96 F27 F66 F7 F11          | Privilege and data exposure.                                |
| WP4   | Leave engine (balances, accrual, comp-off, holidays)              | F15 F16 F29 F40 F59                                          | Depends on WP0 and WP1.                                     |
| WP5   | Exit, F&F settlement and alumni                                   | F55 F56 F21 F57 F94 F95 F46 F25 F38 F54                      | Depends on WP3.                                             |
| WP6   | Data integrity and operations                                     | F19 F20 F30 F47 F48 F51 F61 F62 F67                          | Independent; can run in parallel after WP0.                 |
| WP7   | Responsiveness                                                    | F71 F72 F73 F74 F75 F76 F77 F78                              | Independent UI work.                                        |
| WP8   | Accessibility                                                     | F79 F80 F81 F82 F83 F100                                     | Independent UI work; share tests with WP7.                  |
| WP9   | UI truthfulness, conventions and documentation drift              | F84 F85 F12 F13 F32 F49 F52 F53 F60 F63 F64 F101 F104        | Last; low risk.                                             |
| Notes | Not defects                                                       | F86 (what passed), F103 (correction)                         | Read only.                                                  |

Every finding ID F1–F104 appears exactly once in the table above (in the WP column) and once in section 4.

## 4. Findings, resolutions and acceptance criteria

Format of each entry: **ID, severity, where** → Problem → Resolution → Acceptance. "Where" gives the main files; grep for the named symbols if line numbers moved. Items marked **[live]** must be checked against the local stack.

---

### WP0. Foundations

**F68. P1. `drizzle/migrations/0030_block_post_exit_attendance_and_narrow_grants.sql`**

- Problem: revokes/grants on `public.current_user_roles()`, which no migration creates and no code calls. Applying all migrations to an empty database stops at this statement and skips the `GRANT EXECUTE … TO authenticated` lines after it. The repo cannot rebuild the live schema.
- Resolution: remove the two `current_user_roles()` statements (or create the function in an earlier migration if the live database has one; check with the owner). Re-run 0030 in full.
- Acceptance: a script (`tests/integration/apply-migrations.test.ts` or a CI step) applies `drizzle/migrations/0000…last` to an empty Postgres with the Supabase auth/storage schemas and finishes with exit code 0 and no `ERROR`. [live] `select has_function_privilege('authenticated','public.can_edit_attendance(uuid,date)','execute')` is true afterwards.

**F69. P2. `scripts/seed-company.ts`**

- Problem: prints `Status: SUCCESS … Employees Created: 26` while 1 of 26 accounts existed. No write checks `error`; auth users are created before employee rows but the sign-up trigger (`handle_new_user`, migration 0022) rejects users without a matching employee row, and the employee rows need the auth users; the trigger-created HR row has a random id that collides with the seed's fixed id.
- Resolution: check the result of every upsert/insert and abort with a non-zero exit on the first error; insert employees with `user_id = null`, `status = 'pending'` first so the trigger links them, then create auth users; make the HR account use the fixed id; make the script idempotent.
- Acceptance: on an empty database, `bun scripts/seed-company.ts` creates 26 auth users, 26 employees, 26 `user_roles`, 4 teams + General, and `--verify` passes. Running it twice changes nothing. A forced failure (e.g. revoke insert on `teams`) makes it exit non-zero with the error text. [live] All four personas in appendix A can sign in.

**F70. P3 (blocks verification). `tests/fixtures/playwright-fixtures.ts`, `tests/fixtures/auth-fixtures.ts`, `tests/integration/*`**

- Problem: Playwright signs in with forged JWTs and stubs every `supabase.co` call (everything unmatched returns `[]`), and the "integration" tier uses an in-memory database with no RLS. No test can catch server-function, RLS or trigger defects.
- Resolution: add a real-database harness: start local Supabase (or a Postgres with Supabase roles), apply migrations (F68), seed (F69), and let Playwright sign in through the real form using seed users. Keep the stubbed mode only for pure UI tests and label it. Add helpers `asUser(email)` that returns a JWT-scoped Supabase client for API-level tests.
- Acceptance: a new spec signs in as an employee through the login form with no route interception and reaches `/mark`; an API test using `asUser('rohan.joshi@kirotech.in')` proves an insert into `leave_request_events` is refused before WP1 and allowed after WP1 (through the server function). CI/README document how to run both.

**F31. P3. `tests/e2e/03-standard-leave-approval.spec.ts`, `tests/e2e/06-full-payroll-cycle.spec.ts`, `tests/a11y/accessibility.spec.ts`**

- Problem: steps wrapped in `if (await isVisible())`, final assertions that accept generic text, contrast rule disabled, only 6 screens scanned.
- Resolution: rewrite e2e 03 and 06 without conditional steps and with concrete assertions (request created, approver sees it, state changes, attendance row exists, payslip counts leave); remove `.disableRules(["color-contrast"])`; scan every route per role.
- Acceptance: each rewritten test fails if its main step is skipped (mutate the app or remove a button to prove it); the accessibility spec runs axe with contrast on for all reachable routes of four roles and fails on `serious`/`critical` violations.

**F14. P3. `tests/README.md`, `package.json` (`test:coverage`)**

- Problem: "integration" tests are simulated; coverage script covers 3 files.
- Resolution: rename tiers honestly (`unit`, `simulated`, `real-db`), extend coverage to all `src/lib/*.ts` logic modules, add a coverage threshold for money logic (`payroll.ts`, `fnf.ts`, `leave-balance.server.ts`, `approval.ts`).
- Acceptance: `bun run test:coverage` reports the listed modules and fails below the threshold set by the owner (suggested 80% lines for those four).

**F8. P3. `.prettierrc`, `.prettierrc.json`, `eslint.config.js`**

- Problem: two conflicting Prettier configs; 13,274 `prettier/prettier` errors bury 10 real findings (9 `react-refresh/only-export-components`, 1 `prefer-const` at `src/integrations/supabase/previewAuthStorage.ts:38`).
- Resolution: keep one config (owner picks; `.prettierrc.json` has `endOfLine: auto`), delete the other, run `prettier --write` in a dedicated formatting-only commit, fix the two real rule violations (or narrow the react-refresh rule for `ui/*` variant exports).
- Acceptance: `node node_modules/eslint/bin/eslint.js .` exits 0; the formatting commit changes no logic (`git diff -w --stat` shows only whitespace or line-wrap changes).

**F9. P2. `.gitignore`, `.github/`, `.env`**

- Problem: `.github/` is git-ignored so no CI exists in the repo; `.env` is tracked (holds URL, project id and publishable key only).
- Resolution: add a CI workflow file (kept under a path that Lovable can push, or document the manual equivalent) running typecheck, lint, tests and the migration-apply check (F68). Untrack `.env`, add it and `.env.*` (except `.env.example`) to `.gitignore`, commit a `.env.example`. Check history: `git log -p -- .env` and confirm no service-role key was ever committed; if one was, tell the owner to rotate it.
- Acceptance: a pull request runs the four checks; `git ls-files .env` is empty; `.env.example` lists every variable the app reads; the history check result is reported.

**F10. P3. `.scratch/production-audit/map.md`, `docs/TECHNICAL-AUDIT-AND-REMEDIATION.md`**

- Problem: closed-ticket claims cite wrong migration names (`0029_revoke_sensitive_pii_grants`, `0030_audit_logs`; the repo has `0029_audit_logs_perf_indexes_pii_column_grants`, `0030_block_post_exit_attendance_and_narrow_grants`) and "88/88 tests" (now 159 + 2 skipped). Two "closed" items (F4, F5) are only partly true.
- Resolution: after WP3, update the map entries with the real file names and current numbers; reopen tickets 04 and 05 (redirect sanitizer, audit log) until F4/F5 pass.
- Acceptance: every migration and test count cited in `.scratch/*/map.md` matches `ls drizzle/migrations` and the test runner output.

**F99. P3. `scripts/seed-company.ts` (`getDemoAttendanceAndRequests`, `getFnfSettlementsData`)**

- Problem: seed data is internally inconsistent: Rohan's 2026-09-22 request is `approved` but its attendance entry is `applied` and unlinked (`leave_request_id` null); Tanya (`clearance_pending`) and Gaurav (`notice_period`) have no settlement rows; Rahul (`settlement_drafted`) has net 0.00 and gratuity 0; the settled alumnus has no published payslip; the Sick Leave chain is invalid (F91); demo "today" is fixed at 2026-09-17.
- Resolution: generate demo data relative to the current IST date; link entries to requests; create settlement rows for every leaver stage with realistic amounts; publish at least one payslip for the settled alumnus; use only chains that pass `validateChain`.
- Acceptance: `--verify` includes checks for each of the above and passes; opening `/employees/offboarding` shows a settlement (with clearances) for every listed leaver.

---

### WP1. Leave request and approval pipeline

**F87. P0. `src/lib/approvals.functions.ts` (`submitLeaveRequestRangeCore`), `src/lib/chain-flow.server.ts`, `src/lib/notify.server.ts`**

- Problem: employee-submitted leave runs under the employee's own database session (`db = supabase ?? admin`). Live evidence: the employee can read only their own `employees` row, so approver lookup (`stageApproverUserIds` → `userIdsForEmployees`) returns nobody and the Team Lead and manager stages are skipped; `leave_request_events` has no INSERT policy (403), so "submitted"/"skipped" events are lost; inserting the attendance entry for a future date is refused (403); notifications inserts are refused. All results are ignored, so the employee sees success.
- Resolution: after validating the caller (roles, employee record, exit rules), perform lookup, event writes, attendance upsert and notifications with the admin client, exactly as `decideLeaveRequest` and `punchAttendance` do. Check every result and throw with a clear message on failure; roll back the request rows if a later step fails (use one database function/RPC or compensating deletes). Write `submitted` and `skipped` events with the actor.
- Acceptance: [live] employee submits Casual Leave for a future date: the request is at stage 1 (Team Lead) when the team has an active lead; a `submitted` event exists; an `attendance_entries` row exists for each date with `approval_state = 'applied'` and `leave_request_id` set; the Team Lead has a notification; the Team Lead's "Waiting for your decision" lists it. A real-DB test (WP0) asserts the same with a plain employee token. A forced failure in any step (e.g. drop the notifications table permission) makes the submit fail visibly and leaves no orphan rows.

**F88. P0. `src/lib/chain-flow.server.ts` (`syncRequest`), `src/lib/approvals.functions.ts`, `src/lib/payroll.functions.ts`**

- Problem: approved leave has no attendance entry, so the Report/Mark/Home grids show nothing and payroll counts the day as unmarked Loss of Pay while the balance is still deducted. Live: approved CL on 2026-09-16 → September payslip casual leave 0, LOP 12. The approval toast claims "the day now shows in its code colour".
- Resolution: with F87 the entry exists from submission; additionally make `syncRequest` upsert the entry (creating it if missing, linking `leave_request_id`) on approve, skip-level approve and sweep auto-approve, and delete or reset it on reject/withdraw. Do all state changes and the balance deduction in one transaction (RPC) or with compensation.
- Acceptance: [live] request → approve (by HR, by skip-level manager, by sweep) each produce an approved attendance entry for the day; a September draft payroll run for the employee shows `casual_leave_days = 1` and no Loss of Pay for that day (provided balance allows); rejecting or withdrawing removes the pending entry; a unit test on `computePayslip` inputs from `calculatePayrollRun` covers the leave day.

**F89. P1. `src/routes/_authenticated/requests.tsx`, `src/lib/stage-view.ts`, `src/lib/data.ts`, `src/components/RequestHistory.tsx`**

- Problem: after F87 the UI shows contradictions: "Waiting for first sign-off" although stage 1 was skipped; My Requests says "Approved by manager" when HR approved (approver name lookup fails under RLS and falls back to the word "manager"); a manager sees "No approver available" for the HR step; the Team Lead is told about an override for a request they never received.
- Resolution: expose approver names and stage state through a server function that uses the admin client and returns only what the viewer may see (names of the people on the request's chain, and the actor role and name for each event). Show the real actor role from the event, never a guessed word.
- Acceptance: [live] for a request approved by HR, the employee's My Requests row reads "Approved by HR / Admin" (or the person's name); the HR step lists Kavita Rao to every viewer; the stage text reflects the real current stage; a unit test covers `getStageSummary`.

**F102. P3. `src/lib/data.ts`, `src/components/StagePanel.tsx`**

- Problem: employees cannot see any other employee row, so names of approvers cannot be resolved client-side.
- Resolution: same server function as F89.
- Acceptance: covered by F89's acceptance; additionally no client query selects other people's `employees` rows for an employee session (search `src/` for `from("employees")` in employee-visible components).

**F90. P1. `src/routes/_authenticated/approvals.tsx`, `src/components/home/ApprovalInbox.tsx`, `src/lib/approvals.functions.ts`**

- Problem: on `/approvals`, "Reject request" rejects immediately with no reason (event stored `<no comment>`); the Home inbox has a reason dialog; the server accepts a reject with no comment. `CONTEXT.md` requires an explicit reason for every rejection.
- Resolution: require a non-empty reason in `decideLeaveRequest`, `batchDecideLeaveRequests` and `overrideLeaveRequest` for `action = reject` (server-side, with a clear error), and use the same reject dialog on both screens.
- Acceptance: [live] clicking "Reject request" on `/approvals` opens a reason dialog whose confirm button is disabled until text is entered; a direct call with an empty comment is refused by the server; the stored event has the comment; the employee's notification includes it.

**F43. P2. `src/lib/approvals.functions.ts` (`processLeaveDecision`, `overrideLeaveRequest`, `batchDecideLeaveRequests`)**

- Problem: the approve/reject event is inserted before the compare-and-swap, leaving orphan events (and `resolveVisibleStatus` reads events); no check that the approver is not the requester (HR always passes `canActOnStage`; a manager who manages their own team can approve their own request); skip-level override has no compare-and-swap.
- Resolution: reject `approverEmployee.id === request.employee_id`; perform the swap first and insert the event only if it succeeded (or in one transaction); add the same `eq("status","pending")`/stage swap to skip-level override; keep the F90 reason rule.
- Acceptance: unit/real-DB tests: HR cannot approve or reject their own request (error); two concurrent decisions on one request produce exactly one event and one state change; a skip-level override racing a normal approval cannot leave a rejected request approved.

**F44. P2. `src/lib/approval.ts` (`requestsAwaiting`), `src/routes/_authenticated/approvals.tsx`, `src/components/home/ApprovalInbox.tsx`**

- Problem: a manager never sees requests waiting at a Team Lead stage (documented step-in), and the filter added on the page is dead code; "coverage conflicts" count same-date requests inside the current inbox regardless of team or code, so HR sees false conflicts and real conflicts with already-approved leave are missed.
- Resolution: include stage-role step-in in `requestsAwaiting` (manager for `team_lead` stages of managed teams; HR for all); compute coverage conflicts per team and date against pending plus approved leave of that team, on the server or from scoped data.
- Acceptance: [live] with a request at a Team Lead stage, the team's manager sees it in "Waiting for your decision" with a "step-in" label and can act; the audit event records the manager as actor. A unit test proves two requests from different teams on one date are not flagged, and one request on a date where a teammate already has approved leave is flagged.

**F42. P2. `src/lib/approvals.functions.ts` (`runApprovalTimeouts`), `src/routes/_authenticated/approvals.tsx`, `src/routes/_authenticated/system-health.tsx`**

- Problem: any signed-in user can run the sweep; every approver opening `/approvals` runs it (a read that changes data and writes `approval_timeouts_manual` rows).
- Resolution: restrict `runApprovalTimeouts` to HR; remove the `useEffect` sweep from `approvals.tsx` (the scheduled job is the source of truth); keep the manual button in System Health with a confirmation.
- Acceptance: an employee call returns "Only HR / Admin…"; opening `/approvals` as any role creates no `cron_job_runs` row and changes no request; the button still works for HR.

**F98. P2. (same as F42)** Live confirmation: seeded pending requests were auto-approved when the first approver opened `/approvals`. Resolution and acceptance: as F42.

**F28. P2. `src/lib/chain-flow.server.ts` (`sweepApprovalTimeouts`)**

- Problem: auto-approval sets status `approved`, syncs, then deducts balance in separate steps; a failure in `recordLeaveConsumption` leaves an approved request with no deduction and aborts the rest of the sweep.
- Resolution: perform approve + attendance sync (F88) + balance deduction atomically (one RPC) and continue with the next request on error, recording the failure in the run result.
- Acceptance: a test where the balance write fails leaves the request pending (not approved) and the sweep still processes the remaining requests; the run result lists failures.

**F91. P1. `scripts/seed-company.ts` (`getApprovalChainStagesData`), `src/routes/_authenticated/codes.tsx`, `src/lib/approval.ts` (`validateChain`)**

- Problem: the seeded Sick Leave chain is Team Lead only, which `validateChain` rejects, so no employee can apply for Sick Leave (live: "The last stage must be a Manager or HR / Admin stage…"). The auto-scaffold in `codes.tsx` ignores its own insert errors and builds a two-stage chain where the glossary says single stage.
- Resolution: seed valid chains for every code that requires approval; in `codes.tsx` scaffold the chain on the server with checked results and a chain that passes `validateChain` (Team Lead → Manager; see P10 in section 2.1); block enabling `requires_approval` on a code with no valid chain.
- Acceptance: [live] an employee can submit Sick Leave and Privilege Leave with the seed; creating a new approval-required code yields a valid chain or a clear error; a test iterates all seeded chains through `validateChain`.

**F92. P1. `src/lib/approvals.functions.ts`, `src/lib/approval.ts`, `src/routes/_authenticated/approvals.tsx`**

- Problem: an HR admin's own leave has no possible approver (steps "No approver available", own requests excluded from HR's queue), so it auto-approves by timeout with no human review.
- Resolution: implement decision D10: route to another HR admin when one exists; if none, mark the request "needs owner review", never auto-approve it, and notify the owner/administrator.
- Acceptance: [live] HR applies for leave: another HR admin sees it in "Waiting for your decision"; with a single HR admin the request shows a clear "no eligible approver" state and the sweep does not approve it.

**F97. P3. `src/lib/approvals.functions.ts` (`submitLeaveRequestRangeCore`), `src/routes/_authenticated/requests.tsx`**

- Problem: leave can be requested for past dates, sidestepping "past days are locked; contact your manager", and with F88 produced loss of pay after approval.
- Resolution (D8): accept a past-dated request only if no payslip covers that employee and date; route it through the normal chain with a "past-dated" flag and a required reason; refuse it when a payslip covers the date, with a clear message.
- Acceptance: a request for a date in a period that already has payslips is refused with a clear message; a request within the open period is accepted and flagged.

**F37. P1. `src/lib/approvals.functions.ts` (`submitLeaveRequestRangeCore`), `src/routes/_authenticated/requests.tsx` (`handleQuickPreset`)**

- Problem: a leave range creates one request per calendar date, including weekends and holidays; a Friday–Monday CL charges four days and turns week-offs into CL (which payroll then charges as excess CL).
- Resolution: decision D3: compute the range on the server using the employee's Week-Off Pattern and the Company Holiday calendar; skip non-working days (show them in the confirmation) and charge the balance only for working days. Apply the same to the quick presets and to the balance pre-check.
- Acceptance: [live] a Friday-to-Monday CL request with a 5-day week creates two requests (Friday, Monday); the balance check counts two; a range of only non-working days is refused; unit tests cover 5-day, 6-day, alternate Saturday and holiday-inside-range cases.

**F39. P1. `src/lib/leave-balance.server.ts` (`recordLeaveConsumption`), `src/lib/approvals.functions.ts`, `src/lib/chain-flow.server.ts`**

- Problem: consumption is only ever `+1`; nothing refunds when an approved leave is superseded by a punch, an attendance override, the bulk override, an offboarding withdrawal or skip-level rejection; `HCL` (half-day, weight 0.5 in payroll) consumes 1.0; Report single/bulk overrides can set a leave code as approved without any deduction.
- Resolution: add `restoreLeaveConsumption` and call it on every path that withdraws or supersedes an approved request; consume by the code's day weight (`weightOf`); route Report overrides that set a leave code through the same consumption path (or require an approved request).
- Acceptance: tests: approve → supersede by punch restores the day; approve HCL consumes 0.5; a manager override to CL deducts one day and blocks when the balance is short (or warns per policy); [live] balance shown in System Health matches after each action.

---

### WP2. Payroll correctness and lifecycle

**F33. P0. `src/lib/payroll.functions.ts` (`calculatePayrollRun`, `finalizePayrollRun`)**

- Problem: `finalizePayrollRun` requires `payroll_runs.calculated_at`, but nothing sets it. Commit `4d1866e` added `db.from("payroll_runs").update({ calculated_at: now })`; commit `f21a47a` removed it. Verified live: create → calculate → finalize returns "Calculate the run before finalizing it." Payroll cannot be finalized or published.
- Resolution: set `calculated_at` (server time) after the payslips are written, in the same transaction as the payslip write (F50); keep the finalize freshness check.
- Acceptance: [live] create → calculate → finalize → publish completes for a past month; `calculated_at` is set; a real-DB test covers calculate → finalize and finalize-before-calculate (still refused).

**F34. P0. `src/lib/payroll.functions.ts` (`calculatePayrollRun`, `manualDeductionsByEmployee`), `src/lib/payroll.ts` (`computePayslip`)**

- Problem: recalculation passes every stored deduction as `manualDeductions`, so PF, ESI, PT and TDS keep their first-calculation values (repro: 30 full days on 30,000 gives PF 1,800, PT 200; after attendance drops to 10 days, recalculation keeps PF 1,800 and PT 200, net 8,000 instead of 9,325).
- Resolution: store which deductions HR overrode (e.g. a nullable `override_*` column or JSON `manual_deductions`); on recalculation pass only those as overrides and recompute the rest. `setPayslipDeduction` must write the override marker.
- Acceptance: unit test reproducing the numbers above passes with PF 600, ESI 75, PT 0, net 9,325; a test shows an explicit HR override survives recalculation while untouched deductions update.

**F36. P1. `src/lib/payroll.functions.ts` (`createPayrollRun`, `finalizePayrollRun`, `publishPayrollRun`)**

- Problem: a run can be created, finalized and published for a period that has not ended; publishing the running month permanently underpays; a future month produces all-zero published payslips.
- Resolution: refuse to finalize/publish unless `period_end` is before today (IST); refuse creating a run for a future month; show the reason in the UI.
- Acceptance: tests with a frozen IST date: finalize for the current month is refused; a future month cannot be created; the last month can.

**F65. P3. `src/routes/_authenticated/payroll-runs.tsx`**

- Problem: month picker defaults to the current month and has no maximum.
- Resolution: default to the last completed month; set `max` on the input.
- Acceptance: on load the picker shows the previous month; typing a future month is rejected.

**F35. P0 (conditional). `src/lib/*` server queries, `src/lib/data.ts`, `supabase/config.toml`**

- Problem: no query paginates; PostgREST returns at most 1,000 rows by default. `calculatePayrollRun` reads all attendance entries for the period in one call (about 34 employees × 30 days hits the cap), so payroll is computed from truncated attendance; the Report/Mark queries, `scopedRequestsQuery` and `payslipRunEmployeeKeysQuery` have the same limit. First confirm the project's "Max rows" setting; treat as P0 if it is the default.
- Resolution: add a shared `fetchAll(query)` helper that pages with `.range()` and use it for every list that can exceed 1,000 rows (attendance entries, leave requests with events, payslips, employees, audit logs). Add `count: "exact"` assertions in payroll.
- Acceptance: a real-DB test seeds 60 employees × 31 days and proves payroll uses all 1,860 entries; the Report shows every cell; a unit test for `fetchAll` covers exact multiples of the page size.

**F22. P2. `src/lib/payroll.functions.ts` (`finalizePayrollRun`), `src/lib/approvals.functions.ts` (deletes)**

- Problem: freshness compares `attendance_entries.updated_at > calculated_at`; a deleted entry leaves nothing to compare, and salary, join/exit-date, deduction-override and holiday changes are never checked.
- Resolution: keep an `updated_at`/version on everything the payslip depends on, or store a hash/fingerprint of the calculation inputs on the run and compare it at finalize; deletes of attendance entries must bump a per-employee/period version.
- Acceptance: tests: delete an entry after calculation → finalize refused; change base salary after calculation → refused; no change → allowed.

**F24. P2. `drizzle/migrations` (new), `src/lib/payroll.functions.ts` (`createPayrollRun`)**

- Problem: duplicate or overlapping runs are only prevented in application code (check then insert); no unique/exclusion constraint; `team_id IS NULL` needs special handling.
- Resolution: add an exclusion constraint on `(coalesce(team_id, '00000000-…'), daterange(period_start, period_end, '[]'))` (with `btree_gist`) or partial unique indexes, and turn the constraint error into the existing "already exists" response.
- Acceptance: a real-DB test running two concurrent `createPayrollRun` calls yields exactly one row; an overlapping org-wide + team run is refused by the database.

**F2. P0. `src/lib/payroll.ts` (`computePayslip`), `src/lib/payroll.functions.ts`**

- Problem: whenever `scopedDays < standard_days_per_period` the code prorates, so a full-attendance February (28 days, standard 30) pays 28,000 of 30,000 with zero Loss of Pay (repro). A 31-day month pays 30,000.
- Resolution: decision D1. Compare `scopedDays` with the period's own calendar length (days between `period_start` and `period_end`), prorate only when the employee's scope is shorter than that; keep the clamp for zero LOP.
- Acceptance: unit tests: 28-day February, 29-day leap February, 30- and 31-day months, all present, no LOP → gross equals base salary; mid-month joiner and leaver still prorate; existing payroll tests updated accordingly.

**F1. P0. `src/lib/attendance.ts` (`CODE_CATEGORY`, `CODE_WEIGHT`, `weightOf`, `summarize`), `src/lib/payroll.ts`, `src/lib/payroll.functions.ts`, `src/routes/_authenticated/codes.tsx`**

- Problem: the engine hard-codes categories by short code (P, WO, PH, CL, WFH, LA, HCL, CCL, OD); the Payroll Treatment configured on the Codes screen is never read. Repro: 20 × P + 10 × a custom unpaid code → LOP 0, payable 30, full pay.
- Resolution: decision D2. Load `attendance_codes.payroll_treatment` and day weight for the run, put them into `rule_snapshot` (F23), and derive category/weight from the treatment: paid working, paid non-working, unpaid loss of pay, leave deduction. Codes with no treatment are backfilled per D2 (default `unpaid_loss_of_pay`) and listed under the run's "items requiring attention" for HR review. Keep the short-code table only as the seed default.
- Acceptance: unit tests, one per treatment, prove the pay effect; the repro above yields LOP 10 and payable 20; renaming a code's `short_code` does not change pay; [live] creating an "Unpaid Leave" code with treatment "unpaid" and marking 2 days reduces gross by 2 days.

**F6. P1. `src/lib/payroll.ts`, `src/lib/payroll.functions.ts` (`setPayslipDeduction`)**

- Problem: net pay can be negative (manual `other` deduction 50,000 on 10,000 base gives −40,675); negative deductions are accepted.
- Resolution: reject negative amounts; block or flag deductions exceeding gross at calculation and override time (a payslip may not go below 0; the excess belongs in a Recovery Demand Notice only for F&F).
- Acceptance: tests: negative deduction refused; total deductions above gross refused with a message; existing valid payslips unchanged.

**F50. P2. `src/lib/payroll.functions.ts` (`calculatePayrollRun`, `overrideBlocker`)**

- Problem: available CL balance uses the whole-year balance and subtracts year-to-date `used_days` minus this run's CL, so leave approved for later months lowers this month's balance and later accruals inflate it; payslips are deleted then inserted with no transaction (a failed insert wipes the run and the manual deductions); `overrideBlocker` inserts duplicate `missing_salary` overrides.
- Resolution: compute the balance as of the run's period end (opening + accrual to period end − consumption dated within or before the period); write payslips through one transaction/RPC (delete + insert, or upsert by `(payroll_run_id, employee_id)`); upsert overrides on `(payroll_run_id, employee_id, kind)`.
- Acceptance: tests: leave approved for next month does not change this month's excess-CL; a forced insert failure leaves the previous payslips and manual deductions intact; two identical overrides create one row.

**F23. P2. `src/lib/payroll.functions.ts` (`createPayrollRun`, `publishPayrollRun`, `renderPayslipPdf`)**

- Problem: `rule_snapshot` holds only `salary_rules`; `CONTEXT.md` says it also snapshots leave allowances and custom deduction labels; publish reads the live company profile.
- Resolution: snapshot leave rules, attendance-code treatments (F1), week-off patterns, and company profile fields used on the payslip (labels, disclaimer, legal name) at run creation; publish renders from the snapshot.
- Acceptance: change a deduction label after creating a run; the run's payslip PDF still uses the old label; a unit test asserts the snapshot's keys.

**F41. P1. `src/routes/_authenticated/salary-rules.tsx`, `src/lib/payroll.ts`**

- Problem: "Add team override" copies every org value into the team row (contradicts Sparse Rule Inheritance); "custom" week-off days cannot be set (the select has only 5-day, 6-day, alternate Saturdays; nothing writes `custom_week_off_days`); only four fields are validated; writes go from the browser.
- Resolution: create the team row with only the team id (nulls everywhere) and show inherited values as placeholders; add the custom-days control (decision D12); validate every field by range (rates 0–100, non-negative amounts, standard days 1–31) in a server function used by all writes; do not write the org's statutory fields from a team row.
- Acceptance: [live] adding an override for a team stores nulls; changing the org PT later changes that team's PT; picking Custom lets HR choose weekdays and payroll uses them; invalid values are rejected server-side.

---

### WP3. Access control and security

**F17. P0. `src/lib/approvals.functions.ts` (`punchAttendance`), `src/routes/_authenticated/mark.tsx`, RLS on `attendance_entries` (migrations 0013, 0024, 0030)**

- Problem: an employee can mark themselves with any code for today as approved. Verified live: (1) the Mark screen's brush toolbar lists every active code and saved "Paid Holiday" as approved; (2) with the employee's own token, an upsert of today as `CL` (`requires_approval = true`) with `approval_state = approved` returned HTTP 200; a past date correctly returned 403. `punchAttendance` validates `mode` but never uses it and accepts any `codeId`. No trigger ties `approval_state` to `requires_approval`.
- Resolution: (a) `punchAttendance`: allow only the self-punch codes (define a `self_punchable` flag or restrict to the Present/WFH/OD treatment set) and use `mode`; (b) add a trigger or `WITH CHECK` on `attendance_entries`: for a non-manager writer, a code with `requires_approval` may only be written with `approval_state = 'pending'/'applied'` and a `leave_request_id`; codes such as WO, PH, LA are not self-markable; (c) make the Mark screen use the same server function as Home (also fixes F61) and list only self-markable codes as brushes.
- Acceptance: [live] employee: the brush toolbar offers only self-markable codes; an API upsert of today as CL/approved returns 403; an upsert as PH/WO returns 403; the server function refuses a leave code id; a real-DB test asserts these three; team lead/manager/HR overrides still work.

**F3. P0. `src/lib/company.functions.ts` (`getCompanyProfile`), `drizzle/migrations/0033_scope_team_and_tax_id_reads.sql`**

- Problem: `getCompanyProfile` requires only a login and reads `select("*")` with the service-role client, so any employee gets CIN, GSTIN and PAN through the API; migration 0033's column revoke is bypassed.
- Resolution: call `requireHr` in `getCompanyProfile`, or return only the public column subset to non-HR callers; keep HR reading the full row.
- Acceptance: an employee call returns no `cin`, `gstin` or `pan` (or an error); an HR call returns all; add the test next to `tests/integration/real-db-policies.test.ts`.

**F4. P1. `src/lib/security.ts` (`sanitizeRedirectUrl`), `src/lib/onboarding.functions.ts`, `src/lib/employee.functions.ts` (`resendInvitation`), `src/lib/notify-email.functions.ts`, `src/lib/bulk-onboarding.functions.ts`**

- Problem: the origin-mismatch `throw` is inside a `try` whose `catch {}` swallows it, so `https://evil.example.net/set-password` passes with `APP_URL` set; with no `APP_URL` and no host header (how `onboardUser`'s validator calls it) any host passes, and with host `localhost` any host passes. `sendNotificationEmails` only checks `^https?://`.
- Resolution: move the throw out of the `try`; require `APP_URL` in production (fail closed if unset), compare `URL.origin` exactly, allow only `/set-password` and `/auth`; call the sanitizer from every caller (including `sendNotificationEmails`) and derive `redirectTo` on the server from `APP_URL` instead of trusting the client.
- Acceptance: unit tests: mismatch origin throws; missing `APP_URL` in production mode throws; matching origin passes; `javascript:` still rejected; a test calls each server function with an evil `redirectTo` and gets an error.

**F5. P1. `src/lib/security.ts` (`recordAuditLog`, `logPiiAccess`, `getRecentPiiAccessLogs`)**

- Problem: `recordAuditLog` only catches thrown errors; the Supabase client resolves failed inserts with `{ error }`, so failed audit writes vanish (same bug class `cron-runs.server.ts` fixed). `logPiiAccess` stores to an in-memory array that a serverless runtime discards and nothing calls it.
- Resolution: check `error` and log it (and for security-critical actions fail the request); delete the in-memory buffer, write PII access to `audit_logs` where PAN/UAN/ESI/base salary are read (`listStatutoryDetails`, `listBaseSalaries`, payslip reads by HR).
- Acceptance: a test with a client that returns `{ error }` proves the failure is surfaced; reading statutory details or base salaries creates an `audit_logs` row with the actor and fields; the buffer functions are gone.

**F18. P1 (decision D4). `drizzle/migrations/0029_audit_logs_perf_indexes_pii_column_grants.sql`, `0007_scoped_admin_policies.sql`, `src/lib/nav.ts` (`canManageTeam`), `src/routes/_authenticated/employees.tsx`, `src/lib/onboarding.server.ts`**

- Problem: `authenticated` has UPDATE on `is_pf_eligible`, `pf_capped`, `is_esi_eligible`, `exit_date`, `last_working_day`, `offboarding_status`, `active`, `status`, `email`, `reporting_manager_id`, `skip_level_manager_id`, `hr_contact_id`, `team_id` on `employees`, and the row policy `can_manage_employee` covers managers. `CONTEXT.md` reserves membership, lead appointment and compensation for HR/Admin. `employees.tsx` writes `teams` and `employees.team_id` from the browser; `onboardUser` accepts any `reportingManagerId`, `skipLevelManagerId`, `hrContactId` from a manager.
- Resolution: per D4, revoke the UPDATE grant on those columns from `authenticated` and route the writes through HR-checked server functions (`assignTeam`, `setTeamLead`, `setReportingChain`, `setStatutoryFlags`); validate that referenced people exist, are active and (for reporting/skip-level) hold a suitable role; keep managers' scoped fields only (e.g. shift times, phone).
- Acceptance: [live] with a manager's own token, PATCH of `is_pf_eligible`, `team_id`, `reporting_manager_id`, `skip_level_manager_id` on a team member returns 403; HR still saves all of them via the UI; managers can still onboard employees into their teams but cannot set another person as skip-level manager (error); tests in `tests/integration/rls-enforcement.test.ts` (real DB).

**F58. P2. `drizzle/migrations/0000_attendance_phase1.sql` (`is_admin`), `0025_work_sessions_and_shift_settings.sql`, `0033_scope_team_and_tax_id_reads.sql`**

- Problem: `is_admin()` is `hr_admin OR manager`. It still guards writes to `work_shift_settings` (policy "HR admins manage shift settings") and the new `teams` read policy in 0033, so managers can change org shift times and read every team.
- Resolution: replace `is_admin()` in those policies with `has_role(auth.uid(),'hr_admin')`; rename or drop `is_admin()` so it cannot be misused again; add a check in the policy test that no policy uses it.
- Acceptance: [live] a manager's PATCH on `work_shift_settings` returns 403 and a manager sees only the teams they manage or belong to; `grep -rn "is_admin()" drizzle/migrations` shows only historical files.

**F93. P1 (decisions D4, D6). `src/routes/_authenticated/employees.tsx` (`setTeamLead`), `src/lib/employee.functions.ts` (`setEmployeeRole`), RLS functions `is_team_lead_of`, `can_view_employee`, `can_edit_attendance`**

- Problem: HR can name any employee (even role `employee`, member of another team) as a team's lead with no validation, no audit row and no notification (live: Rohan made lead of General while role employee); RLS view/edit rights follow `teams.lead_employee_id` alone, so that person gains attendance-edit rights over the team without the role. Roles are single-valued in the UI; setting a role leaves the person leading nothing. Multi-role is not creatable although `CONTEXT.md` documents it.
- Resolution: move the lead appointment into a server function that requires HR, requires the person to be an active member of that team (D4/P3: a Team Lead belongs to the team they lead) and to hold or be granted the `team_lead` role, enforces one team per lead, writes an audit row and a notification; make the RLS helper require the role as well as the lead pointer; allow multiple roles per user in the People screen (D6).
- Acceptance: [live] appointing a non-member or an employee-role person is refused (or grants the role explicitly with a confirmation); the audit log shows `set_team_lead`; an employee named lead by direct table write gains no attendance edit rights (RLS test); a user can be Manager + Team Lead and sees both capabilities.

**F26. P2. `src/lib/approvals.functions.ts` (`overrideAttendanceEntry`, `batchOverrideAttendanceEntries`), `src/routes/_authenticated/mark.tsx`, `src/routes/_authenticated/report.tsx`**

- Problem: `date` is not format-validated; future dates are accepted (ADR-0009 requires presence codes ≤ today); `codeId` is not checked; nothing stops an approver editing their own attendance (verified live: a team lead set their own past unmarked day to Present via the Report, and `mark.tsx` lets any approver backfill past days for themselves).
- Resolution: validate `YYYY-MM-DD` and reject future presence codes; verify the code exists and is not archived; reject `employeeId === caller` for past dates (HR self-edit needs a second approver or is flagged); enforce the same rules in the batch path and remove the `isApproverOrAdmin` past-date exception in `mark.tsx`.
- Acceptance: tests: invalid date, future `P`, unknown code, archived code, self-edit of a past day each fail server-side; [live] the team lead's own past cell is read-only in the Report and the API call is refused.

**F45. P2. `src/lib/approvals.functions.ts` (`batchOverrideAttendanceEntries`)**

- Problem: it supersedes a leave request only when the client sends `leaveRequestId` (the single override looks it up); no date validation; the admin-client writes bypass the RLS rule (migration 0030) that blocks attendance after the last working day or for settled employees, so overrides can create attendance before joining, after exit or for archived employees.
- Resolution: look up linked/active requests server-side for every entry; share one validation function with F26 that also checks join date, exit date/last working day and `settled_and_archived`.
- Acceptance: tests: overriding a day before the join date, after the last working day, or for an archived employee is refused; overriding a day with a linked pending request withdraws it even if the client omits its id.

**F96. P2. `src/lib/approvals.functions.ts` (override functions), `src/lib/security.ts`, `src/lib/notify.server.ts`**

- Problem: verified live, a team lead's correction to an employee's day left `created_by` empty, no `audit_logs` row, and no notification to the employee.
- Resolution: write an audit row (actor, employee, date, old code, new code, reason optional) and set `created_by`/`updated_by` for every attendance change by an approver; notify the employee ("Your attendance for <date> was updated to <code> by <role>"); include the change in the employee's request/attendance history.
- Acceptance: [live] after a team lead correction, `audit_logs` has a row with old and new values, the employee sees a notification, and `attendance_entries.created_by` (or an `updated_by` column) is the actor.

**F27. P2. `src/routes/auth.tsx`, `src/routes/set-password.tsx`, `src/lib/security.ts`, `supabase/config.toml`, `src/lib/employee.functions.ts`**

- Problem: no forgot/reset password flow; password complexity is enforced only in the browser; `resendInvitation` refuses non-pending employees so a locked-out active employee has no recovery; `mark_first_login` errors are ignored.
- Resolution: add "Forgot password" (`resetPasswordForEmail` with a sanitized redirect to a reset page) and an HR "send reset link" action; enforce the password policy server-side (Supabase Auth password requirements in config or a server function that sets passwords); check the `mark_first_login` result.
- Acceptance: [live/manual with a mail catcher] a user can request a reset and set a new password that must meet the policy; a direct call to `auth.updateUser` with a weak password is refused by the auth server; a failed `mark_first_login` is surfaced.

**F66. P3. `src/lib/fnf.functions.ts` (`getFnfSettings`, `listClearanceCatalog`), `src/lib/leave-rules.functions.ts` (`listLeaveRules`)**

- Problem: read functions require only a login while the neighbouring writes are HR-only.
- Resolution: require HR for the settings and catalog reads; keep leave rules readable only if the employee UI needs them (return the minimum fields), otherwise HR-only.
- Acceptance: an employee call to each function returns an authorisation error (or minimal data where the UI needs it); HR unchanged.

**F7. P2. `vite.config.ts`, `public/_headers` (new) or `src/server.ts`**

- Problem: no CSP, `X-Frame-Options`/`frame-ancestors`, HSTS, `Referrer-Policy` or `X-Content-Type-Options`; the app handles payroll and PII.
- Resolution: add response headers at the platform layer (`_headers` under `public/`) or in `src/server.ts`; start CSP in report-only mode; account for Google Fonts (or self-host them, F52), the Supabase origin and the inline theme script (nonce or hash).
- Acceptance: `curl -I` on `/` and `/auth` shows the headers; the app loads with no CSP violations in the console in enforcing mode; embedding the app in an iframe on another origin is blocked.

**F11. P2. `drizzle/migrations/0033_scope_team_and_tax_id_reads.sql`, `tests/integration/real-db-policies.test.ts`**

- Problem: the new `teams` policy (any employee visible in the team) relies on `employees` RLS not referencing `teams` back (recursion risk), hides empty teams from managers/leads who do not lead them, and uses `is_admin()` (F58).
- Resolution: after F58, run the live queries as employee, lead, manager and HR; add a case for an empty team; document the recursion check.
- Acceptance: the live block of `real-db-policies.test.ts` runs in CI against the local stack and passes for the four roles, including a team with no members.

---

### WP4. Leave engine (balances, accrual, comp-off, holidays)

**F15. P1 (decision D7). `drizzle/migrations` (new), `src/lib/leave-balance.server.ts` (`getOrInitializeLeaveBalance`, `rolloverAnnualBalances`, `accrueMonthlyLeaveBalances`), ADR-0019**

- Problem: ADR-0019 requires `leave_balances` unique on `(employee_id, code_id, year)`; migrations keep `UNIQUE (employee_id, year)` and only add `code_id`. `getOrInitializeLeaveBalance` falls back to "the general row" when no row exists for the code, so all leave types share one pool (monthly allowances add together; comp-off is spendable as casual leave); rollover reads with `.maybeSingle()` (errors when several rows exist and skips the employee) and upserts on `employee_id,year`, dropping `code_id`; carry-forward uses `salary_rules.limit(1)` (an arbitrary team row) instead of the org default and the per-code `leave_rules.max_carry_forward`.
- Resolution: migration to drop the old unique constraint and add `(employee_id, code_id, year)` with `code_id NOT NULL`; remove the fallback; make rollover iterate per employee per code using `resolveLeaveRule` for the cap; use the org default rule where a rule is needed.
- Backfill (D7): keep each existing row as the balance of the code its `code_id` tags, create empty rows for the other codes, never reset a balance; the migration must be re-runnable.
- Acceptance: [live] an employee with CL and CCL balances has two rows; accruing CL does not change CCL; consuming CCL does not touch CL; rollover caps each code by its own `max_carry_forward`; tests cover a two-code employee and the rollover of both.

**F16. P1. `src/routes/api/public/cron/leave-accrual.ts`, `leave-rollover.ts`, `work-sessions.ts`, `src/lib/leave-balance.server.ts`, `drizzle/migrations` (new)**

- Problem: accrual adds `accrued + monthly_allowance` on every call with no month marker (a retry or manual run double-credits); rollover upserts `accrued_days: 0, used_days: 0` for the target year, so re-running it, or running it after January accrual, zeroes data; both routes derive the year from `new Date().getFullYear()` (server UTC, ADR-0009 requires IST); the schedules for accrual, rollover and work sessions are not defined anywhere in the repo (only bulk-upload purge in 0017).
- Resolution: record `(employee_id, code_id, year, month)` accruals (unique) and skip existing; make rollover insert-only or additive with a marker and never overwrite `accrued`/`used`; use `getCurrentYearInIst()`; commit the schedules as a migration (`cron.schedule` calling the routes with the cron token) and document them.
- Acceptance: [live] calling accrual twice in a month credits once; calling rollover twice leaves balances unchanged; a run at 2026-12-31T19:00Z uses year 2027 in IST; the migration creates four scheduled jobs visible in `cron.job`; System Health lists all four job names.

**F29. P2. `src/lib/leave-balance.server.ts` (`creditCompOffIfEligible`), `src/lib/approvals.functions.ts`**

- Problem: check-then-act with an `audit_logs` marker (two concurrent punches can both credit, and the marker write can be lost, F5); eligible codes hard-coded to `["P","WFH","OD"]`; the comp-off code is `compOffCodes?.[0]` among `CCL`/`CO`; the Mark screen never triggers it (F61).
- Resolution: use a unique `(employee_id, date)` comp-off credit table (or unique index on the credit record) so the second insert fails; derive eligible codes from Payroll Treatment "paid working"; pick the comp-off code by configuration, not array position; call from the single punch/override path.
- Acceptance: tests: two concurrent credits produce one credit; marking Present on a company holiday or week-off credits exactly once whichever screen is used; marking on a working day credits nothing.

**F40. P1 (decision D5). `src/lib/holidays.functions.ts` (`claimOptionalHoliday`, `getMyOptionalHolidayClaims`), `src/routes/_authenticated/holidays.tsx`**

- Problem: the claim picks code `PH` (no approval needed), so it is auto-approved although the docs say "subject to quota and approval"; no date guard (an employee can claim an optional holiday for a past unmarked day, converting Loss of Pay to a paid day); it upserts over any existing entry (including an approved leave) without superseding it; the quota counts any attendance on optional-holiday dates (even a plain `P`); the quota is hard-coded at 2.
- Resolution: implement D5: route through the approval chain with a dedicated code or flag; refuse past dates outside the open period; refuse when an approved request/entry exists; count only claims (a `claimed_optional_holiday` marker); read the quota from Leave Rules.
- Acceptance: tests and [live]: a claim creates a pending request; a past-date claim is refused; a claim on a day with existing leave is refused; working on an optional holiday does not consume the quota; changing the quota in Leave Rules changes the limit.

**F59. P2. `src/routes/_authenticated/settings_.organization.tsx`, `src/lib/leave-rules.functions.ts`, approvals UI**

- Problem: `policy_warning_threshold` is collected and stored but nothing reads it; the glossary says WFH and On Duty thresholds alert approvers.
- Resolution: when an approver views a request for a code with a threshold, count the employee's approved plus pending days of that code in the month and show an advisory chip "Nth WFH day this month (limit N)"; never block.
- Acceptance: with a threshold of 2 for WFH, the third request in a month shows the advisory in `/approvals` and the Home inbox; unit test for the counter; no advisory below the threshold.

---

### WP5. Exit, F&F settlement and alumni

**F55. P1. `src/routes/_authenticated/home.tsx`, `src/components/AppShell.tsx`, `src/lib/nav.ts`, `src/lib/fnf.functions.ts` (`getMyFnfSettlement`)**

- Problem: there is no Alumni Vault screen. `getMyFnfSettlement` has no caller; the nav item "Alumni Vault" points to `/home`, which renders the normal work cockpit with live "Check In: Office"/"Remote (WFH)" buttons (verified live as the settled alumnus); `mark.tsx` tells alumni to "visit the Alumni Vault on the home page". The dead `HomeHero` that held the vault was deleted earlier.
- Resolution: build the vault as the alumnus's `/home`: settlement statement, relieving and experience certificate, no-dues certificate (download buttons calling the existing PDF server functions), published payslips, the window end date, and an "access expired" state; hide all work controls for alumni.
- Acceptance: [live] signing in as the settled alumnus shows the vault with three document downloads that open valid PDFs and a payslip list; no check-in buttons; after the window (set `alumni_portal_days` to 0 in a test) it shows the expired state and no downloads.

**F56. P1. `src/lib/fnf.functions.ts` (`verifyHrOrSelf`, `renderFnfStatementPdf`, `renderRelievingLetterPdf`, `renderNoDuesCertificatePdf`)**

- Problem: an employee can generate their F&F statement, relieving certificate and no-dues certificate at any stage (even in the notice period) and after the 90-day window; only HR should get drafts.
- Resolution: for non-HR callers require `settlement.status = 'settled'` and `isAlumniAccessActive(...)`; HR unchanged.
- Acceptance: tests: an employee in `notice_period` or `settlement_drafted` is refused; a settled alumnus inside the window succeeds; after the window (D9) refused; HR always allowed.

**F21. P2 (decision D9). `src/lib/payroll.functions.ts` (`payslipDownloadUrl`), RLS on `payslips`, storage policy `can_access_payslip_file`, `src/lib/fnf.ts` (`isAlumniAccessActive`)**

- Problem: the 90-day window is enforced only in `getMyFnfSettlement`; an archived alumnus keeps payslip access forever.
- Resolution: apply `isAlumniAccessActive` in `payslipDownloadUrl`, in the payslip RLS policy or query, and in the storage policy for settled employees.
- Acceptance: with the window elapsed the alumnus gets no payslip rows and no signed URL; within the window both work; HR access unaffected; real-DB test.

**F57. P1. `src/lib/employee.functions.ts` (`offboardEmployee`), `src/lib/fnf.functions.ts` (`finalizeAndSettleFnfCore`), RLS helpers `has_role`, `is_admin`, `is_team_lead_of`, `src/routes/_authenticated/route.tsx`**

- Problem: neither path removes access: no auth-user ban, no role removal; `has_role()` and the server role checks read `user_roles` and ignore `employees.active` and `offboarding_status`. A settled alumnus with HR or manager role is confined only by the client route guard. `offboardEmployee` (People page) sets `active=false` but leaves `offboarding_status='active'`, creates no settlement, and `punchAttendance` only blocks archived users.
- Resolution: on offboarding set the auth user `banned_until` to the last working day end (via the admin API) or revoke sessions at that time; make `has_role`-based checks and the server helpers treat inactive/archived users as having no operational roles (alumni keep only vault access); make the People-page "Offboard" call the same lifecycle as the F&F pipeline (set `offboarding_status`, create the settlement) instead of a second path; block `punchAttendance` and work-session writes after the last working day (F95).
- Acceptance: [live] after offboarding with a past last working day, sign-in fails (or the session is revoked) for the employee; an archived user with HR role cannot call an HR server function; `offboarding_status` is not `active` after the People-page action; a settlement row exists.

**F94. P1. (same as F57).** Verified live: after "Employee offboarded" the person still received a valid sign-in token (`banned_until` empty), saw the full menu and punched attendance, although the dialog promises sessions and passwords are terminated. Resolution and acceptance: as F57; additionally the dialog text must match what the code does.

**F95. P1. `src/components/home/CockpitHome.tsx`, `drizzle/migrations` (`work_sessions`, `work_breaks` RLS)**

- Problem: (verified live) the alumnus sees live check-in buttons (refused with "Account has completed settlement"); with his own token an insert into `work_sessions` returned HTTP 201 (no exit or archive check on that table).
- Resolution: F55 removes the buttons; add a `can_edit_work_session(employee_id, date)` check (active, not archived, date ≤ last working day) to the INSERT/UPDATE policies of `work_sessions` and `work_breaks`.
- Acceptance: [live] an alumnus insert into `work_sessions` returns 403; an active employee still can check in.

**F46. P2. `src/lib/fnf.functions.ts` (`updateClearanceCheckpoint`, `finalizeAndSettleFnfCore`, `getFnfSettings`, `listClearanceCatalog`), `drizzle/migrations/0019_fnf_settlement_and_offboarding.sql`**

- Problem: the lock trigger covers only `fnf_settlements`; `fnf_clearances` can be edited after settlement; editing a clearance updates `asset_recovery_amount` but not the drafted net and finalize does not recompute, so the settled net can be stale; finalize locks the settlement then updates the employee without checking the result (a failed second write leaves a settled settlement on an active employee); the read functions need only a login (F66).
- Resolution: add a trigger blocking edits to `fnf_clearances` once the settlement is `settled`; recompute the totals inside `finalizeAndSettleFnfCore` from current inputs and compare with the draft (refuse if different); run lock + employee update + leave clean-up in one transaction; check every result.
- Acceptance: tests: editing a clearance on a settled settlement fails; changing a recovery amount after drafting forces a re-draft before finalize; a simulated failure of the employee update rolls back the lock.

**F25. P2 (decision D1). `src/lib/fnf.functions.ts` (`calculateFnfDraft`, `finalizeAndSettleFnfCore`)**

- Problem: prorated salary is `min(standardDays, day-of-LWD)/standardDays` of base with no Loss of Pay or unpaid leave (unlike monthly payroll); LWD 28 Feb pays 28/30 (F2 class); the double-payment guard added in commit `2aaadca` checks only draft runs, not a run finalized between drafting and settling.
- Resolution: compute exit-month pay with the same `computePayslip` function and attendance as payroll (single source of truth); re-check `exitMonthAlreadyPaid` at finalize against finalized/published runs.
- Acceptance: tests: exit on 28 Feb with full attendance pays the full base under D1; unmarked days reduce the amount; finalizing after the exit month's run was finalized pays 0 for that month.

**F38. P1. `src/lib/fnf.functions.ts` (`calculateFnfDraft`)**

- Problem: leave encashment sums `carried_forward + accrued − used` over every `leave_balances` row for the employee with no year filter, so a day carried into 2026 is counted in the 2025 closing balance and again as 2026 carried-forward, and lapsed days are still counted; all codes are pooled (F15).
- Resolution: use only the current calendar year's rows for encashable codes (per `leave_rules`), excluding non-encashable codes such as comp-off if policy says so.
- Acceptance: unit test: 2025 row (0 cf, 12 accrued, 6 used) and 2026 row (3 cf, 6 accrued, 2 used) encash 7 days, not 13; a per-code test excludes codes marked non-encashable.

**F54. P3. `src/lib/nav.ts` (`canReachPath`), `src/routes/_authenticated/employees_.offboarding.tsx`**

- Problem: a manager can open `/employees/offboarding` (added whenever `/employees` is reachable) but every function on it requires HR; the page shows a message instead of redirecting.
- Resolution: make `/employees/offboarding` and `/onboard` reachable only for the roles that can use them (HR for offboarding).
- Acceptance: `nav.test.mjs` asserts manager and team lead cannot reach `/employees/offboarding`; a manager visiting it is redirected to `/home`.

---

### WP6. Data integrity and operations

**F19. P1. `scripts/backup-db.ts`, `.gitignore`, `docs/runbooks/`**

- Problem: each table is read with one `select("*")` and no pagination, so tables over 1,000 rows (attendance) are silently truncated while the script prints `OK (1000 rows)`; output goes to `./backups/`, which is not git-ignored and contains PAN/UAN/salary; the table list omits `audit_logs`, `fnf_*`, `company_profile`, `leave_rules`, `work_sessions`, `work_breaks`, `notification_templates`, `cron_*`; no restore procedure exists.
- Resolution: page with `.range()` (share `fetchAll` from F35), compare with `count: "exact"` and fail on mismatch, add `backups/` to `.gitignore`, extend the table list to every table (derive it from the schema), write a checksum manifest, add `scripts/restore-db.ts` and `docs/runbooks/backup-restore.md` (encryption or storage guidance).
- Acceptance: [live] with 1,500 attendance rows the backup contains 1,500; the script exits non-zero when a count differs; a restore into an empty database reproduces row counts; `git check-ignore backups` prints `backups`.

**F20. P1. `src/routes/_authenticated/holidays.tsx` (import, `XLSX.read … cellDates: true`, `toISOString().slice(0, 10)`)**

- Problem: Excel date cells arrive as JS `Date` values at 23:59:50 the previous day in IST, so every imported holiday is one day early (repro: 2026-01-26 imports as 2026-01-25 on an IST machine). Bulk onboarding is unaffected because it uses `raw: false, dateNF`.
- Resolution: read with `raw: false, dateNF: "yyyy-mm-dd"` (as `bulk-upload.ts`) or format from local date parts; add a preview step showing the parsed dates.
- Acceptance: unit test parsing a workbook with a date cell of 2026-01-26 under `TZ=Asia/Kolkata`, `TZ=UTC` and `TZ=America/New_York` returns `2026-01-26` in all three.

**F30. P3. `src/lib/pdf.server.ts` (`escapeText`)**

- Problem: every non-ASCII character becomes `?`, corrupting accented or Indic names, non-ASCII company names and the ₹ sign on legal documents.
- Resolution: embed a Unicode-capable font (subset TTF via a small PDF library or write the CID font in the writer) or, if the current writer cannot, switch to a library that supports it; render "Rs." or "INR" only as an explicit fallback.
- Acceptance: a test renders a payslip for "Şrí Ünnikrishnan / रोहन" and extracts the text from the PDF with the exact characters; the ₹ sign renders.

**F47. P2. `src/components/WorkClock.tsx`, `src/components/home/CockpitHome.tsx`, `src/lib/worktime.ts`, `src/lib/worktime.server.ts`, RLS on `work_sessions`/`work_breaks`**

- Problem: break start/end and check-out are written from the browser using the device clock; the cockpit does not check Supabase errors before showing a success toast; RLS allows any values for any date; the cockpit target is hard-coded to 8h 30m; `sweepWorkSessions` sends "you haven't logged in" reminders on scheduled week-offs (it skips only company holidays and leave) and an overnight shift (end before start) is auto-checked-out at once with 0 minutes.
- Resolution: move check-in/out and breaks to server functions using server time and the configured cap; check all errors; read the target from the employee's effective shift; make the sweep respect week-off patterns and handle overnight shifts (end < start means next day); add a DB check that `check_out_at ≥ check_in_at` and date matches IST date.
- Acceptance: tests: a rejected write shows an error toast; a 22:00–06:00 shift is not auto-closed at once; week-off employees get no reminder; [live] a direct API insert with a forged `check_in_at` far from now is refused.

**F48. P2. `src/lib/departments.ts` (`getDepartmentForEmployee`)**

- Problem: departments are guessed with substring rules (`includes("hr")`, `"ui"`, `"ops"`, `"qa"`) and with demo names (`"kavita"`, `"vikram"`, `"singhania"`, `"vp"`) that misclassify ordinary names ("Chris", "Build Team") and leak demo data into production code; the dashboard counts people on leave or week-off as "not checked in".
- Resolution: add `department` to `teams` (nullable text) editable by HR, group by it (default "Unassigned"), delete the heuristics and names; exclude approved leave, week-offs, holidays and not-yet-joined employees from "not checked in".
- Acceptance: unit tests: "Chrome Team" is not Human Resources; no employee name appears in `departments.ts`; a person on approved leave is not counted as not checked in.

**F51. P2. `src/lib/notify.server.ts`, `src/lib/payroll.functions.ts`, `src/lib/approvals.functions.ts`**

- Problem: `notify()` ignores insert errors; `sendZohoCliqNotification` is not awaited (on a Workers runtime it can be cancelled after the response); leave details go to one shared channel; `notifyRunsReady` runs the full blocker scan for every draft run on every punch and decision.
- Resolution: check and log insert errors (surface for security-relevant notices); await webhook posts inside `ctx.waitUntil` or a queue and keep names out of the shared channel where the docs say approvers are alerted individually; debounce `notifyRunsReady` (once per run per minute) or move it into a scheduled job.
- Acceptance: a failing insert is logged and visible in System Health; the webhook call completes before the response ends in a Workers-like test; 100 punches trigger at most one blocker scan per run per interval.

**F61. P2. `src/routes/_authenticated/mark.tsx`, `src/components/WorkClock.tsx`, `src/components/home/CockpitHome.tsx`**

- Problem: check-in is implemented three ways (server `punchAttendance`; the Mark page writing attendance directly plus the clock creating the session with the device clock; the cockpit's check-out without cap or `break_minutes`), so the same day gets different data depending on the screen; comp-off credit and notifications happen only on the server path.
- Resolution: one server function each for check-in, break start/end and check-out; all screens call them.
- Acceptance: performing the same day on Home and on Mark produces identical rows (attendance, session, breaks, comp-off, notifications); a search of `src/` finds no direct `from("attendance_entries").upsert` in a component.

**F62. P3. `src/components/home/TodayStatus.tsx`**

- Problem: the roster lists every active employee as "not marked", including people who have not joined, are on a scheduled week-off or company holiday, or have exited; it offers quick-mark for them; any code in category "other" counts as leave.
- Resolution: filter by join/exit dates, week-off pattern and holidays; classify leave by Payroll Treatment (F1).
- Acceptance: on a Sunday (5-day week) nobody is "not marked"; a future joiner is not listed; unit test for the filter.

**F67. P3. `src/components/HrWorkHoursDashboard.tsx` (`stepDate`), `src/routes/_authenticated/employees_.offboarding.tsx`, `src/lib/payroll.functions.ts` (date loops)**

- Problem: date stepping parses UTC and formats with local `setDate`/`toISOString`, correct in IST but wrong behind UTC; offboarding defaults use `new Date().toISOString()` (off by one before 05:30 IST).
- Resolution: use the helpers in `src/lib/timezone.ts` everywhere (`getTodayInIst`, `formatDateInIst`) and add a small `addDaysIso` helper.
- Acceptance: `grep -rn "toISOString().slice(0, 10)" src` returns no date-of-day derivations; tests under `TZ=America/New_York` and `TZ=Asia/Kolkata` give the same day.

---

### WP7. Responsiveness

**F71. P1. `src/components/AppShell.tsx`, `src/lib/nav.ts`**

- Problem: the HR header (13 nav items) needs about 1,366px; at 1024px the page overflows by 334px, at 1280px by 78px; labels wrap onto two lines; the bell and Sign out are pushed off-screen. Manager overflows 108px at 1024; team lead 7px. `CONTEXT.md` says the desktop nav is for 1024px and up and must not wrap.
- Resolution: collapse rarely used items under a "More" menu or switch to the drawer below a breakpoint measured for the longest role (about 1400px for HR), keep the right-hand controls always visible, prevent label wrapping (`whitespace-nowrap`).
- Acceptance: [live] for HR, manager, team lead and employee, at 1024, 1100, 1180, 1280, 1366 and 1440px, `document.documentElement.scrollWidth - innerWidth <= 0` and the Sign out button is inside the viewport with the header ≤ 64px tall; a Playwright test (real login) asserts it.

**F72. P1. `src/components/AppShell.tsx`, `src/routes/_authenticated/employees.tsx`, `approvals.tsx`**

- Problem: at 320px every page scrolls horizontally (14px typical; `/employees` 26px because the table is not inside a scroller; `/approvals` 39px); the header user block and check-in chip do not fit.
- Resolution: let the header shrink (truncate name, hide the chip label under 360px), wrap tables in a horizontally scrollable container with a focusable region, and constrain fixed-width action groups.
- Acceptance: [live] at 320px no route reachable by HR overflows the page (`scrollWidth <= innerWidth`); only inner scroll regions scroll.

**F73. P2. `src/routes/_authenticated/employees_.offboarding.tsx`**

- Problem: at 375px the tab strip ("All / Notice / Clearance / Drafts / Settled") and the table overflow the page by 43px.
- Resolution: make the tab list horizontally scrollable and wrap the table.
- Acceptance: [live] no page-level overflow at 375px; the tab list scrolls.

**F74. P2. `src/routes/_authenticated/report.tsx`, `CONTEXT.md`**

- Problem: on a phone the Report shows about three day columns beside a 192px frozen name column; the documented touch drawer (tap the frozen employee cell for a full-month view with 44px targets) does not exist (tapping does nothing).
- Resolution: build the drawer (a `Sheet`) with the employee's month as a list or 7-column grid, 44px cells, and edit actions gated by the same permissions; narrow the frozen column on small screens.
- Acceptance: [live] at 375px tapping an employee name opens a drawer with that employee's days, each ≥ 44×44px, editable per permission; the frozen column ≤ 120px.

**F75. P2. mark, home, requests, employees, codes screens**

- Problem: measured at 375px: Home 5 of 19 interactive elements under 44px, Mark 18 of 54 (calendar cells about 40px), My Requests 4 of 11, My Payslips 2 of 6; `/employees` has 40–50 targets under 24px (row checkboxes, icon buttons); `/codes` 36 of 40 under 44px.
- Resolution: enforce a minimum 44×44px hit area on touch layouts (padding or `min-h-11 min-w-11`) for the phone-first screens; at least 24×24 everywhere (WCAG 2.2).
- Acceptance: [live] script (from appendix A) reports zero interactive elements under 24px on any route and zero under 44px on Home, Mark, My Requests, My Payslips, Profile at 375px.

**F76. P3. `src/routes/_authenticated/*`, `src/components/HrWorkHoursDashboard.tsx`**

- Problem: elements with computed font size under 11px: Home 23, Report 38, Work Hours 54 (46 uses of `text-[9px]`/`text-[10px]`); the type scale minimum is 11px.
- Resolution: replace with `text-[11px]` or the Caption token.
- Acceptance: `grep -rEn "text-\[(9|10)px\]" src` returns nothing; the live scan reports zero text under 11px.

**F77. P3. `src/components/AppShell.tsx`**

- Problem: the mobile menu is an inline panel, not a slide-out drawer; the toggle has no `aria-expanded`/`aria-controls`; Escape does not close it; focus stays on the toggle; the 20 menu links come after every other header control in tab order.
- Resolution: use the existing `Sheet`/`Dialog` primitive (focus trap, Escape, focus return) or add the missing semantics and move focus to the first link on open.
- Acceptance: [live] toggle exposes `aria-expanded` true/false; Escape closes and returns focus to the toggle; the first Tab after opening lands on the first menu link.

**F78. P3. `src/styles.css`, `src/routes/_authenticated/my-payslips.tsx`, animated elements**

- Problem: with a doubled root font size the header controls move off-screen and the page overflows by about 1,390px (text-size setting, not browser zoom); `animate-pulse` continues under `prefers-reduced-motion: reduce`.
- Resolution: use `motion-safe:` for animations or a global `@media (prefers-reduced-motion: reduce)` reset; test the layout at `html{font-size:200%}`.
- Acceptance: [live] with reduced motion emulated, no element has a running animation; at 200% root font size at 1280px controls remain reachable (drawer layout).

---

### WP8. Accessibility

**F79. P1 (axe: critical). `src/components/HrWorkHoursDashboard.tsx`, `src/routes/_authenticated/holidays.tsx`, `chains.tsx`, `salary-rules.tsx`**

- Problem: 51 unlabeled date/time inputs on `/work-hours` (the date picker and every per-employee shift start/end); Edit and Delete icon buttons on every holiday row have no accessible name (12 flagged, also for the employee role); 5 "Add a team route…" selects on `/chains` have no label; one unnamed button on `/salary-rules` (not isolated).
- Resolution: add `aria-label` (include the employee/holiday/team name) or visible labels; name the `salary-rules` button (find it with axe `button-name`).
- Acceptance: axe (`button-name`, `label`, `select-name`) reports zero violations on `/work-hours`, `/holidays`, `/chains`, `/salary-rules` for HR and `/holidays` for employees.

**F80. P1. `src/components/StatusChip.tsx`, `src/styles.css`, attendance cell colours, `src/components/ui/button.tsx` (success/approve variants)**

- Problem (axe, contrast on): amber-700 `#bb4d00` on `#f8f0e4` is 4.44:1 (the prescribed warning ink, on every page); emerald-600 `#009966` on white 3.65:1 and on the page tint 3.48:1, and white text on the emerald-600 Approve button 3.65:1; white on green-600 `#16a34a` 3.29:1 (Present cells, light and dark); white on indigo `#6366f1` 4.46:1; muted `#84888f` on near-white 3.5:1; destructive `#db1c22` on its tint 4.24:1; amber-600 on white 3.19:1; dark theme `/employees`: red `#c90019` on dark surfaces about 3.0:1 (25 failures).
- Resolution: darken the affected tokens (amber-800, emerald-700, green-700, indigo-600, red-600/700 on tints), pick chart/cell colours with a checker, and update the documented tokens in `CONTEXT.md` **after** owner approval.
- Acceptance: axe `color-contrast` reports zero violations on Home, Mark, Approvals, Report, Employees, Codes, Payroll Runs, Requests, My Payslips, Holidays in light and dark, at 375 and 1440px; the accessibility spec no longer disables the rule (F31).

**F81. P2. `src/routes/_authenticated/mark.tsx` (calendar and brush toolbar)**

- Problem: day buttons are named "1", "2", …, "17 P", "22 CL": no month, weekday or status wording; no `aria-current` on today; no grid role and 30 separate tab stops; weekday headers are plain text; brush toggles have no `aria-pressed`; pending vs approved differs only visually.
- Resolution: give each day an accessible name like "Thursday 17 September 2026, Present, approved" (or "…, casual leave, waiting for approval"), `aria-current="date"` for today, `role="grid"` with roving tabindex and arrow-key navigation, column headers for weekdays, `aria-pressed` on brushes.
- Acceptance: the accessibility tree lists full names for every day; arrow keys move between days with one tab stop for the grid; the brush toolbar announces its pressed state; the missing-day glyph rule from `CONTEXT.md` is implemented (F84).

**F82. P2. `src/routes/_authenticated/report.tsx`**

- Problem: about 790 focusable cells (26 employees × 30 days) with no roving tabindex, table role or caption (the cell labels themselves are good, F103).
- Resolution: `role="grid"` with roving tabindex and arrow-key movement, `caption`, and skip links to the totals.
- Acceptance: one Tab stop enters the grid; arrows move by cell; Home/End/PageUp/PageDown work; tab-stop count on the page is under 60.

**F83. P2. `src/routes/_authenticated/employees_.offboarding.tsx`, `system-health.tsx`, `salary-rules.tsx`, `settings_.organization.tsx`**

- Problem: 5 `aria-controls` point to ids that do not exist (tab panels not rendered; axe critical); the scrollable table region on `/system-health` is not focusable (axe serious); heading order skips a level on `/salary-rules` and `/settings/organization`.
- Resolution: render the tab panels (or use non-tab buttons), add `tabIndex={0}` and a label to scroll regions, fix heading levels.
- Acceptance: axe `aria-valid-attr-value`, `scrollable-region-focusable`, `heading-order` report zero on those routes.

**F100. P3. `src/routes/_authenticated/mark.tsx`**

- Problem: for a past unmarked day the dialog explains the lock and still lists every status button, which the client then refuses.
- Resolution: hide or disable the buttons for locked days and offer "Ask your team lead" instead.
- Acceptance: the locked dialog has no enabled status buttons for an employee.

---

### WP9. UI truthfulness, conventions and documentation drift

**F84. P3. `src/components/home/CockpitHome.tsx` (lines ~418–432), `src/routes/_authenticated/mark.tsx`**

- Problem: (a) "Compliance Guardrail — 100% Up to Date — Zero un-marked Loss of Pay days" is a literal string shown to everyone; (b) "Pending Approvals: N active" counts the viewer's own requests while the approver inbox is below it; (c) Mark's month summary shows "Payable Days: 1" 21 days into the month (no implicit week-off/holiday credit, F60); (d) the 10-day matrix marks Saturdays and Sundays "—" like an unmarked working day, and the Mark calendar shows nothing for missing past days although `CONTEXT.md` requires an explicit glyph.
- Resolution: compute (a) from data (count of unmarked past working days) or remove; relabel (b) "My open requests" and add a separate "Waiting for you" count; reuse the payroll calculation for (c) or label the figure as "recorded days"; render week-offs/holidays distinctly and add the missing-day glyph (`·`) on the Mark calendar.
- Acceptance: [live] with unmarked past days the guardrail card shows the count and a warning state; the labels match what they count; weekends show a week-off marker; unit tests for each derived number.

**F85. P3. `src/routes/auth.tsx`**

- Problem: signing in lands on `/mark` for every role, not Home.
- Resolution: navigate to `/home` (owner to confirm; `set-password` may keep `/mark`).
- Acceptance: after sign-in each role lands on `/home`.

**F12. P3. `src/routes/_authenticated/*`, `src/components/*` (78 lines)**

- Problem: `rounded-lg/xl/2xl`, `shadow-md/lg/xl`, gradients and pill badges contradict the design conventions (e.g. `employees.tsx:346,367`, `employees_.offboarding.tsx:312–341`, `home.tsx:48`, `mark.tsx:299`, `CockpitHome.tsx`, `NotificationBell.tsx`).
- Resolution: replace with `rounded-md`, `shadow-none`/`shadow-xs`, `Panel`/`StatusChip` primitives.
- Acceptance: `grep -rEn "rounded-(lg|xl|2xl|full)|shadow-(md|lg|xl)|bg-gradient" src/routes src/components | grep -v components/ui` returns nothing (allowed exceptions listed in a comment next to each use).

**F13. P3. `src/lib/notify-email.functions.ts`**

- Problem: managers can send "announcements" (glossary: published by HR); one Zoho Cliq message per recipient (up to 200); Cliq failures ignored; people without a `user_id` are reported as "sent".
- Resolution: restrict `announcement` to HR; send one webhook message per announcement; report per-recipient delivery honestly.
- Acceptance: a manager call for `announcement` is refused; sending to 50 people posts one webhook message; recipients without an account are listed as "not delivered".

**F32. P3. `src/components/AppShell.tsx`, `src/lib/fnf.ts` (`computeCompletedYears`), see also F76/F67**

- Problem: the idle timer is per tab, so an idle second tab signs out the whole session while the user works in another; the timeout is client-side only; gratuity eligibility compares rounded-up years to the 5-year minimum (4 years 7 months qualifies). (Tiny text and UTC dates are tracked in F76 and F67.)
- Resolution: share activity across tabs with `BroadcastChannel`/`localStorage`; document that the timeout is client-side or add a server-side session limit; apply decision D11: eligibility is completed service against a setting (default 5.0 years, `fnf_settings.gratuity_min_years`), never the rounded-up years; rounding affects only the amount.
- Acceptance: activity in tab A prevents sign-out from tab B; a test proves 4 years 7 months is not eligible at the default 5.0 threshold, 5 years is, and the amount for an eligible 5 years 7 months rounds to 6 years.

**F49. P2. `src/routes/_authenticated/codes.tsx`, `chains.tsx`, `salary-rules.tsx`, `employees.tsx`**

- Problem: attendance codes, approval chains, salary rules and teams are written straight from the browser with only RLS behind them; no server validation; chain save is delete-all-stages then insert (a failure leaves a chain with no stages; in-flight requests point at renumbered stages); renaming a code's `short_code` breaks the payroll engine (F1); the auto-scaffold ignores its own insert errors (F91).
- Resolution: server functions (HR-checked, audited, validated) for every configuration write; save chains in one transaction with stage ids kept stable, and refuse edits that would orphan a pending request (or migrate them explicitly); lock `short_code` of codes in use.
- Acceptance: a search of `src/routes` for `.insert(`/`.update(`/`.upsert(`/`.delete(` on configuration tables finds none; a failed chain save leaves the previous chain intact; editing a chain with pending requests shows an impact preview.

**F52. P3. `src/routes/_authenticated/requests.tsx`, `my-payslips.tsx`, `src/routes/__root.tsx`, `src/components/ErrorBoundary.tsx`, `src/lib/company.functions.ts`, server functions**

- Problem: the "1-click leave" Undo never appears (it reads `result.id`, the server returns `requestIds`); presets use the device clock and fall back to the first leave code if `CL` is missing; `window.open` after an `await` is blocked by mobile popup blockers; Google Fonts are loaded from a third party (preload plus duplicate stylesheet) on an HR app; `ErrorBoundary` shows stack traces to every user; many server functions return raw database error messages; `Home`, `ChainIssues` and `NotificationBell` queries have no error state.
- Resolution: fix each item: read `requestIds`; use `getTodayInIst()`; navigate or use an anchor for downloads; self-host the font; show diagnostics only in development; map errors to user messages; add error states.
- Acceptance: [live] Undo cancels the created request; a payslip opens on iOS Safari emulation; the network tab shows no third-party font request; the production error screen shows no stack; a simulated query failure shows an error state on the three components.

**F53. P3. Documentation vs behaviour (settled by D4, D5, D6, D12 and proposal P10)**

- Problem: team and membership assignment by managers; optional-holiday approval and quota; custom week-off days; auto-scaffold chain shape; the "logo" in `CONTEXT.md` Settings while the letterhead is typographic; multi-role and persona switcher.
- Resolution: the code changes are in F18/F93 (D4), F40 (D5), F93 (D6), F41 (D12) and F91 (P10). Do not edit `CONTEXT.md` or ADRs; the wording changes are proposals P1–P11 in section 2.1. For the logo: F104 (D13) builds upload and rendering; the ADR-0017 wording is proposal P11.
- Acceptance: a short "docs vs code" table in the pull request lists each item above with the finding that fixes it; after the related findings pass, no behaviour tested by their acceptance criteria contradicts `CONTEXT.md` except the items listed in section 2.1, which are awaiting the owner's wording approval.

**F60. P2. `src/routes/_authenticated/report.tsx`, `src/lib/data.ts`, `src/lib/payroll.functions.ts`**

- Problem: the lock indicator is empty for team leads and managers (`payroll_runs` and `payslips` are HR-only under RLS), so locked cells look editable until a save fails; month totals ignore implicit week-off/holiday credit so they do not match the payslip; the CSV export leaves names and codes unescaped (a value starting with `=`, `+`, `-` or `@` runs as a formula); the bulk-apply progress bar is fake; future days are blocked only in the browser.
- Resolution: expose a server function returning locked `(employee, date)` ranges to approvers; compute totals with the shared payroll function (or label them "recorded"); prefix such values with `'` in CSV; show real progress or a spinner; enforce future-day blocking server-side (F26).
- Acceptance: [live] a team lead sees locked cells disabled for a finalized period; a name `=1+1` exports as text; totals equal the payslip's present/leave days for a test month; the progress bar is removed or reflects batches.

**F63. P3. `src/routes/_authenticated/system-health.tsx`**

- Problem: shows "01:15 UTC Daily (pg_cron)" as a hard-coded string (`CONTEXT.md` forbids naming `pg_cron` in admin screens); it will be wrong if the schedule changes; the year selector uses the device clock.
- Resolution: read schedules from `cron.job` through a server function and show them in IST without infrastructure names; use `getCurrentYearInIst()`.
- Acceptance: the page shows each job's IST time from the database and no "pg_cron" text; a test changes the schedule and the page follows.

**F64. P3. `src/routes/_authenticated/my-payslips.tsx`**

- Problem: an unconditional pulsing green "Tax Compliant" chip is shown to every employee (asserts something the app does not check; pulse conflicts with the motion rules).
- Resolution: remove it or replace it with a factual statement (e.g. "Latest payslip published on <date>").
- Acceptance: no static compliance claim remains; no pulsing animation on the page.

**F101. P3. (source not isolated)**

- Problem: React warning "Can't perform a React state update on a component that hasn't mounted yet" (a side effect in render) was logged once while browsing as HR.
- Resolution: reproduce with React StrictMode and the console open on `/approvals` and `/home`; move the offending setState into `useEffect`.
- Acceptance: a Playwright run over all routes for HR reports no `console.error` other than expected network errors.

---

**F104. P2 (decision D13). Company logo upload does not exist. `src/routes/_authenticated/settings_.organization.tsx`, `src/lib/company.functions.ts`, `src/lib/data.ts` (`companyProfileQuery`), `src/components/AppShell.tsx`, `src/routes/auth.tsx`, `src/routes/set-password.tsx`, `src/lib/pdf.server.ts`, `src/lib/payroll.functions.ts` (`renderPayslipPdf`), `src/lib/fnf.functions.ts` (PDF renderers), new migration**

- Problem: the owner requires that HR can upload the company logo in Settings. Today the `company_profile.logo_url` column and a server-function field exist, but Settings has no logo control (it is not editable anywhere), there is no storage bucket for it, nothing in the app renders it, and `pdf.server.ts` cannot embed images. `CONTEXT.md` lists "logo" under Settings, while ADR-0017 and the Typographic Letterhead glossary entry rule out image dependencies ("Avoid: PDF logo block"). `saveCompanyProfile` also accepts any client-supplied `logo_url` string, which would let a client point the app at an arbitrary URL.
- Resolution:
  1. Migration: a public-read storage bucket `branding` (the logo is not sensitive and must load on the sign-in page), 1 MB file limit, allowed types `image/png` and `image/jpeg`, INSERT/UPDATE/DELETE only for `has_role(auth.uid(), 'hr_admin')`; add `company_profile.logo_pdf_url text` for the PDF variant.
  2. Server functions `uploadCompanyLogo` and `removeCompanyLogo` (HR-checked with `requireHr`): validate the file's magic bytes (PNG or JPEG only; refuse SVG, GIF, WebP and anything renamed), size ≤ 1 MB, dimensions 64–1024 px per side; store a versioned filename (cache busting); produce a flattened JPEG variant on a white background for PDFs (in the browser with a canvas before upload, or on the server); update `logo_url` and `logo_pdf_url`; write an `audit_logs` row (`upload_company_logo` / `remove_company_logo`). `saveCompanyProfile` must ignore any client-supplied `logo_url`.
  3. Settings UI (HR only): file picker plus drag-and-drop, live preview at the sizes it will appear, constraints stated next to the control, remove button, clear error messages, keyboard and mobile friendly, accessible name on the control.
  4. Render the logo: replace the "AP" monogram in `AppShell` and on the sign-in and set-password pages; alt text is the brand name (or legal name), and `alt=""` only where a text name sits right next to it; hide the image if it fails to load.
  5. PDFs: extend `pdf.server.ts` with JPEG embedding (an image XObject with `DCTDecode`, no new dependency) and place the logo at the left of the typographic letterhead on payslips, F&F statements, relieving letters and no-dues certificates. With no logo, output is unchanged.
  6. Content-Security-Policy (F7) must allow `img-src` for the Supabase storage origin.
- Scope (confirmed by the owner): app header, sign-in pages and PDFs. HR signs in and uploads the logo themselves; do not add a default or seeded logo.
- Acceptance: [live] HR uploads a PNG and a JPEG in Settings: after reload the header and the sign-in page show the logo; a payslip PDF for a published run contains exactly one image XObject and the logo is visible; employee, team lead and manager sessions cannot upload (the control is hidden and the API returns 403); uploading an SVG, a 3 MB file, an image over 1024 px, and a text file renamed `.png` are each refused server-side with a readable message; "Remove" restores the "AP" monogram and text-only PDFs; `audit_logs` has one row per upload and removal; a direct `saveCompanyProfile` call with a foreign `logo_url` does not change the stored URL; axe reports no missing-alt violations on `/auth` and `/home`; unit tests cover magic-byte validation and the JPEG embedding output (a valid PDF that opens and shows the image).

---

### Notes (not defects)

**F86. What passed (do not regress).** Skip link works; visible focus ring on all 40 sampled tab stops; one `h1` and one `main` per page; unique page titles; `lang="en"`; the leave dialog is labelled, traps focus and inerts the background (the first Escape is consumed by the native date field, which is normal); the notification bell exposes `aria-expanded` and closes on Escape; route guards for employee, team lead, manager, HR and alumnus; approve, reject, withdraw and skip-level override change state and notify correctly; the same-day and past-day rules hold at the database (403 on a past-date write).

**F103. Correction.** The Report grid cells do have labels ("Rohan Joshi 2026-09-18: Not marked") and a "·" glyph for missing days. The tab-stop count (F82) stands; the missing-name concern applies only to the Mark calendar (F81).

---

## 5. Appendix A: local environment for the [live] checks

Prerequisites: Docker Desktop running, Supabase CLI, Bun, Node.

1. Start the stack (from the repo root; skips services the app does not need):
   `supabase start -x studio,edge-runtime,vector,logflare,imgproxy,mailpit,postgres-meta,supavisor,realtime`
   Note the API URL (`http://127.0.0.1:54321`), the publishable key, the secret key and the DB container name (`supabase_db_<project_id>`).
2. Apply migrations in order (after F68 this needs no workaround):
   `for f in $(ls drizzle/migrations/[0-9][0-9][0-9][0-9]_*.sql | sort); do docker exec -i supabase_db_<id> psql -U postgres -d postgres -v ON_ERROR_STOP=1 -q < "$f"; done`
3. Seed (after F69 this needs no workaround; before it, pause the trigger as `supabase_admin` with `PGPASSWORD=postgres`, seed, restore, and insert missing `user_roles` by hand):
   `SUPABASE_URL=http://127.0.0.1:54321 VITE_SUPABASE_URL=http://127.0.0.1:54321 SUPABASE_SERVICE_ROLE_KEY=<secret> bun scripts/seed-company.ts`
4. Run the app against the local stack with the live `.env` overridden:
   `SUPABASE_URL=http://127.0.0.1:54321 VITE_SUPABASE_URL=http://127.0.0.1:54321 SUPABASE_PUBLISHABLE_KEY=<pub> VITE_SUPABASE_PUBLISHABLE_KEY=<pub> SUPABASE_SERVICE_ROLE_KEY=<secret> VITE_SUPABASE_PROJECT_ID=local LOVABLE_CRON_SECRET=local-test-secret node node_modules/vite/bin/vite.js dev --port 8080 --host 127.0.0.1`
5. Demo users (password is `DEMO_PASSWORD` in `scripts/seed-company.ts`): HR `kavita.rao@kirotech.in`, manager `vikram.singhania@kirotech.in`, team lead `arjun.mehta@kirotech.in`, employee `rohan.joshi@kirotech.in` (same team as the lead, skip-level manager Vikram), settled alumnus `harish.pillai@kirotech.in`, others per `getEmployeesSeedSpecs()`.
6. Token for API-level checks: `POST /auth/v1/token?grant_type=password` with the publishable key as `apikey`; use the returned `access_token` as the bearer for `/rest/v1/*`.
7. Stop when done: kill the dev server, `supabase stop`. Never point these steps at the project in `.env`.

Useful scripted checks used in the audit (recreate as tests): overflow (`document.documentElement.scrollWidth - innerWidth`), interactive elements under 24/44px, unnamed controls, axe-core with `wcag2a/aa/21a/21aa/22aa` and contrast on, tab-order and focus-ring sampling.

## 6. Appendix B: definition of done for the whole programme

- [ ] WP0 complete: an empty database can be rebuilt from the repo, seeded, and tested end to end in CI.
- [ ] End-to-end scenario passes on real data (add as a Playwright spec, no stubs): employee requests leave → team lead sees and approves → manager/HR approves → attendance shows leave → September payroll counts the leave day, no Loss of Pay → run finalizes and publishes → payslip PDF downloads.
- [ ] Employee cannot approve own attendance codes or read tax IDs; manager cannot change statutory flags or team membership (real-DB tests).
- [ ] Offboarded and settled users cannot sign in or call role-gated functions; alumnus sees the vault.
- [ ] No route overflows at 320px; the HR header fits at 1024–1440px; axe reports zero serious/critical violations with contrast on for every role's routes in light and dark.
- [ ] The owner has received the proposed wording changes P1–P11 (section 2.1) and has approved, edited or declined each; the agent has not edited `CONTEXT.md` or ADRs.
- [ ] `tsc`, lint, unit, real-DB, e2e and build all pass; no finding in this document is left without a recorded outcome (fixed, declined by owner with reason, or deferred with an owner-approved date).

## 7. Appendix C: what this audit did not cover

Not read or tested: bulk upload/onboarding commit paths and `bulk-upload.ts` in depth; the interior of the F&F, bulk-upload, notify and profile dialogs; PDF rendering beyond `escapeText`; ADRs 0001–0008, 0012–0018, 0020–0025 (compared only where cited); `docs/*.md` other than the two audit documents; a real screen reader, Firefox, Safari and real touch devices; browser zoom at 200%/400%; Windows high-contrast mode; invitation and set-password emails (no mail service locally); Zoho Cliq delivery; multi-role users (cannot be created from the UI); the manager approval stage end to end (the seeded chain skipped it, F87); payroll finalize/publish (blocked by F33). Treat these areas as unaudited, not as clean.
