# Findings register, round 3 (remaining code): F33–F54

Continues `findings.md` (F1–F14) and `findings-round2.md` (F15–F32). Same severity scale. "Reproduced" = I ran the real code and saw the output. Everything else is read from source, migrations or git history, not run against a live database. Items marked _(conditional)_ depend on a setting I could not see.

## Amendments to earlier findings

- **F17 (self-approval) is worse than first reported.** `mark.tsx` writes attendance straight from the browser and builds its "brush" toolbar from every active code, so an employee can self-mark `WO` (Week Off), `PH` (Paid Holiday) or `LA` from the UI. The seeded codes with `requires_approval = false` are P, WO, PH, WFH, LA and OD. Payroll credits WO and PH as paid days. No API trick is needed. The Mark screen also skips `punchAttendance`, so it creates no work session, no comp-off credit and no run-ready notification.
- **F18 (manager write access)** is partly a deliberate design. `nav.ts:canManageTeam` documents that managers write `employees.team_id` and `employees.tsx` writes `teams.lead_employee_id` and `employees.team_id` from the browser. `CONTEXT.md` says only Admins allocate memberships and appoint Team Leads. The docs and the design disagree, so this needs your decision, not just a fix.
- **F22 (finalize freshness)** is moot until F33 is fixed, because finalize cannot pass its first check.
- **F26 (self-override)**: `mark.tsx` also lets any approver backfill their own past days (`isApproverOrAdmin` skips the past-date lock), not just the report screen.

## P0

### F33. Payroll can never be finalized: `calculated_at` is read but never written (regression)

- `finalizePayrollRun` (`payroll.functions.ts:589`) throws "Calculate the run before finalizing it." unless `payroll_runs.calculated_at` is set. Nothing in the repo sets it: no update in `calculatePayrollRun`, no trigger, and migration `0032` only adds the column with a `NULL` default.
- History: commit `4d1866e` added `db.from("payroll_runs").update({ calculated_at: now })` to `calculatePayrollRun`; commit `f21a47a` ("Changes", 19 Sep 2026) removed that line and left the finalize check in place.
- Impact: no run can move draft → finalized → published, so payslips cannot be issued. No unit or integration test calls `finalizePayrollRun` (grep of `tests/` finds none), and `e2e/06` wraps every step in `if (await isVisible())`, so nothing caught it.
- Not confirmed against the live database (a trigger not in the migrations would change this).
- Fix: set `calculated_at` after the payslip insert, and add a real test for calculate → finalize.

### F34. Recalculating a run keeps the old PF, ESI, PT and TDS (Reproduced)

- `calculatePayrollRun` loads the previous payslips and passes every stored deduction as `manualDeductions`. Because every payslip row stores all five deduction values, `computePayslip` treats all of them as manual overrides on every recalculation.
- Repro with the same inputs: first calculation for 30 full days on 30,000 gives PF 1,800, ESI 0, PT 200. After attendance changes to 10 payable days, "recalculate" keeps PF 1,800 and PT 200 and gives net 8,000; a fresh calculation gives PF 600, ESI 75, PT 0 and net 9,325.
- Impact: the "Recalculate wages" button only refreshes gross. Statutory deductions stay frozen at the first calculation, including after base-salary or attendance corrections.
- Fix: track which deductions HR actually overrode (a flag or separate column) and recompute the rest.

### F35. Unpaginated reads hit the 1,000-row PostgREST cap, including payroll _(conditional)_

- No query in the app pages results (no `.range()` anywhere). Supabase's default `max_rows` is 1,000, and `supabase/config.toml` sets nothing, so I assumed the default.
- `calculatePayrollRun` reads every attendance entry for the period for all employees in one call. At roughly 34 employees × 30 days the result is silently truncated, and missing days are then charged as Loss of Pay. The same limit applies to `monthEntriesQuery` (Report/Mark for HR and managers), `scopedRequestsQuery`, `payslipRunEmployeeKeysQuery` (all payslips ever) and `runPayslipsQuery` (fine per run).
- Impact: wrong payslips and a Report grid that shows truncated data as unmarked days for organisations above about 33 employees. The perf test targets 100 employees, so this scale is expected.
- To confirm: check the project's API "max rows" setting. Fix: paginate server reads and use `count: "exact"` checks.

### F36. A run can be finalized and published for a period that hasn't ended

`createPayrollRun` accepts any `YYYY-MM`. `calculatePayrollRun` counts days only up to today (`countUntil = min(periodEnd, today)`), and finalize and publish never check `period_end ≤ today`. Publishing the current month early permanently underpays by the remaining days; a future month produces all-zero payslips that can be published and become immutable.

## P1

### F37. Leave ranges include weekends, holidays and week-offs and charge balance for them

`submitLeaveRequestRangeCore` creates one request per calendar date with no weekend or holiday filter. A Friday–Monday CL request creates four requests, consumes four days of balance, and turns Saturday and Sunday into CL. In payroll, marked dates skip the implicit week-off credit, so extra CL becomes Loss of Pay once the balance runs out. The "Extend your upcoming weekend" presets in `requests.tsx` add to this.

### F38. F&F leave encashment sums balances across all years

`calculateFnfDraft` reads every `leave_balances` row for the employee with no year filter and adds `carried_forward + accrued − used` per row. A day carried into 2026 is counted once in the 2025 row's closing balance and again as 2026 `carried_forward_days`; days that lapsed at rollover are still counted. Encashment is overstated for anyone with more than one year of history. Also pooled across codes (F15).

### F39. Balance is never given back when approved leave is superseded; half days consume a full day

`recordLeaveConsumption` is only ever called with `+1`; there is no reversal anywhere. Punching attendance over an approved leave day, an attendance override, the batch override and skip-level rejection paths all mark the leave withdrawn without restoring `used_days`. `HCL` (half-day, weight 0.5 in payroll) consumes 1.0 on approval.

### F40. Optional holiday claims skip approval, allow past dates and overwrite entries

`claimOptionalHoliday` chooses code `PH` (no approval needed), so the claim is auto-approved although `CONTEXT.md` says optional holidays are "subject to quota and approval". It has no date guard, so an employee can claim an optional holiday for a past unmarked day, which bypasses the past-attendance lockout and turns Loss of Pay into a paid day. It upserts over any existing entry (including an approved leave) without superseding it, counts any attendance on optional-holiday dates (even a plain `P`) against the quota, and hard-codes the quota at 2.

### F41. Salary rule team overrides clone the full org rule; custom week-off days can't be set

`salary-rules.tsx:addOverride` copies every org value into the new team row, which is the cloning that "Sparse Rule Inheritance" in `CONTEXT.md` prohibits. Later org changes then don't reach that team for the copied fields. The Week-Off selector offers only 5-day, 6-day and alternate Saturdays, and nothing writes `custom_week_off_days`, although `CONTEXT.md` lists custom days. Rule values are validated for four fields only (PF/ESI rates, PT and carry-forward are unchecked), and the write goes straight from the browser.

## P2

### F42. Any signed-in user can run the approval sweep

`runApprovalTimeouts` (`approvals.functions.ts:785`) uses `requireSupabaseAuth` with no role check. Any employee can trigger the sweep repeatedly and write `approval_timeouts_manual` rows to `cron_job_runs`.

### F43. Decision flow: orphan events, no self-approval guard, batch rejection reason only in the UI

- `processLeaveDecision` inserts the approve/reject event before the compare-and-swap update. If the swap fails, the event stays, and `resolveVisibleStatus` derives "approved" from a manager's approving event, so history can show an approval that never took effect.
- Nothing stops HR from approving their own request (`canActOnStage` returns true for `hr_admin`), or a manager from approving their own if they manage their own team. Only the client hides own requests.
- `overrideLeaveRequest` (skip-level) has no compare-and-swap, so it races the sweep and normal decisions.
- `batchDecideLeaveRequests` accepts a reject with no comment; the required reason exists only in the dialog.

### F44. Approver inbox hides step-in items and mis-flags coverage conflicts

`requestsAwaiting` shows a manager only requests at manager stages, although the server lets a manager step in for a team-lead stage. Coverage conflicts count same-date requests among the requests currently in the inbox regardless of team or code, so HR sees false conflicts across teams and real conflicts with already-approved leave are missed.

### F45. Batch attendance override trusts the client and bypasses the post-exit block

`batchOverrideAttendanceEntries` supersedes a leave request only when the client sends `leaveRequestId` (the single override looks it up). It validates no dates, and its admin-client writes bypass the RLS rule (migration 0030) that blocks attendance after the last working day or after settlement. Overrides can therefore create attendance before joining, after exit, or for archived employees.

### F46. F&F: clearances editable after settlement, stale totals, non-atomic finalize

- The lock trigger from migration 0019 covers only `fnf_settlements`; `fnf_clearances` has none, and `updateClearanceCheckpoint` has no status check, so recovery amounts can change after settlement.
- Editing a clearance updates `asset_recovery_amount` but not the drafted net, and `finalizeAndSettleFnfCore` does not recompute, so the settled net can be stale.
- Finalize locks the settlement, then updates the employee without checking the result; a failed second write leaves a settled settlement on an employee who is still active.
- `getFnfSettings` and `listClearanceCatalog` need only a login.

### F47. Work-hours data is client-authored and partly wrong

- Break start/end and check-out are written from the browser using the device clock, and `CockpitHome`/`WorkClock` don't check the Supabase error before showing a success toast, so a rejected write still says "Break started". RLS on `work_sessions` and `work_breaks` allows an employee or manager to write any values for any date.
- The cockpit target is hard-coded to 8h 30m regardless of the configured shift.
- `sweepWorkSessions` sends "you haven't logged in" reminders on scheduled week-offs (it only skips company holidays and leave), and an overnight shift (end before start) is auto-checked-out at once with 0 minutes worked.

### F48. Department roll-ups use hard-coded names and substring guesses

`departments.ts:getDepartmentForEmployee` infers departments from team names with `includes("hr")`, `includes("ui")`, `includes("ops")` and so on, and from employee emails and names containing `"kavita"`, `"vikram"`, `"singhania"`, `"vp"`. It misclassifies ordinary names ("Chris", "Build Team") and embeds demo data in production code. "Not checked in" counts people on leave or week-off.

### F49. Privileged configuration is written from the browser with only RLS behind it

`codes.tsx`, `chains.tsx`, `salary-rules.tsx` and `employees.tsx` write attendance codes, approval chains, salary rules and teams directly through the Supabase client. Consequences: no server validation (only what the page does); chain save is delete-all-stages then insert, so a failure leaves a chain with no stages and in-flight requests pointing at renumbered stages; renaming a code's `short_code` breaks the payroll engine, which is keyed by short code (F1); the auto-scaffold creates a two-stage chain (Team Lead then Manager) where the glossary says a single stage, and ignores its own insert errors.

### F50. `calculatePayrollRun` leave-balance and write-safety issues

- Available CL balance uses the whole-year balance and subtracts "prior used" as year-to-date `used_days` minus this run's CL, so CL approved for later months reduces this month's balance and later accruals inflate it, creating or hiding excess-CL Loss of Pay.
- Payslips are deleted then inserted with no transaction; if the insert fails the run has no payslips and manual deductions are lost.
- `overrideBlocker` inserts duplicate `missing_salary` overrides.

### F51. Notifications: failed inserts ignored, webhook fire-and-forget, run-ready check on every punch

`notify()` ignores insert errors (same class as F5). `sendZohoCliqNotification` is not awaited, which on a Workers runtime can be cancelled after the response returns. Leave details go to one shared webhook channel instead of the specific approver. `notifyRunsReady` runs the full blocker scan for each draft run on every punch and every decision.

## P3

### F52. Front-end rough edges

- The "1-click leave" preset's Undo never appears: it reads `result.id`, but the server returns `requestIds`. It also computes dates from the device clock and falls back to the first leave code if `CL` is missing.
- `my-payslips.tsx` opens the signed URL with `window.open` after an `await`, which popup blockers reject on mobile browsers.
- `__root.tsx` loads Google Fonts from a third party (preload plus a duplicate stylesheet link) on an HR app, and there is no CSP (F7).
- `ErrorBoundary` shows stack traces and component stacks to every user in production, and many server functions pass raw database error messages to the toast.
- `company_profile.logo_url` is collected and stored but never rendered.
- `Home`, `ChainIssues` and `NotificationBell` queries have no error state.

### F53. Doc and code mismatches that need your decision

- Team and membership assignment by managers (see F18 amendment).
- Optional holiday approval and quota (F40).
- Custom week-off days (F41).
- Auto-scaffold chain shape (F49).
- `CONTEXT.md` says "Settings … logo"; the letterhead is typographic and the logo is unused.

### F54. `/employees/offboarding` is reachable for managers but its data functions are HR-only

`canReachPath` adds `/employees/offboarding` whenever `/employees` is reachable, and every function on that page requires HR. A manager reaches the page shell and gets errors.

## Checked and fine (round 3)

- `overrideAttendanceEntry` scoping for non-HR callers matches the documented hierarchy.
- The 90-day check for the F&F sheet, the clearance gate and pending-leave block in finalize, and the create-run overlap check work as coded.
- Bulk salary and bulk onboarding both enforce HR-only salary and team scope server-side.
- `sendNotificationEmails` announcement content is plain text, so no HTML injection.
