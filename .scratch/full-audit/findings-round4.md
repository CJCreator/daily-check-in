# Findings register, round 4 (remaining pages): F55–F67

Continues `findings.md` (F1–F14), `findings-round2.md` (F15–F32) and `findings-round3.md` (F33–F54). Same severity scale. Everything here is read from source or migrations, not run against a live database.

## Amendments to earlier findings

- **F44 (approver inbox)**: the step-in filter in `approvals.tsx` lets a manager act on a team-lead stage, but it runs on the output of `requestsAwaiting`, which has already removed those items for a manager who is not also a team lead. So the manager step-in the docs describe is only reachable through the skip-level path. The finding stands; the cause is `approval.ts:requestsAwaiting`.
- **F42 (any user can run the sweep)**: `approvals.tsx` calls `runApprovalTimeouts` in a `useEffect` on every mount, so the sweep runs (and writes an `approval_timeouts_manual` row) each time any approver opens the page.
- **F39 (balance never consumed or restored)**: the Report screen's single and bulk overrides can set a leave code such as CL as approved with no balance deduction at all, in addition to never refunding a superseded approval.

## P1

### F55. The Alumni Vault screen does not exist

- `getMyFnfSettlement` has no caller anywhere in `src/`. The nav item "Alumni Vault" points to `/home`, which renders the ordinary work cockpit (check-in buttons, shift gauge, approvals) for a settled alumnus. `mark.tsx` tells alumni to "visit the Alumni Vault on the home page to download your official separation documents and past payslips", and there is nothing to visit.
- The flow-logic audit found the vault UI lived in the dead `HomeHero` component and deleted that component; the vault was not rebuilt.
- The server functions for self-service downloads exist (`renderFnfStatementPdf`, `renderRelievingLetterPdf`, `renderNoDuesCertificatePdf` accept HR or the employee), so only the UI is missing. `CONTEXT.md` defines the vault as a core exit deliverable.

### F56. Settlement documents can be downloaded at any stage, with no 90-day window

`verifyHrOrSelf` (`fnf.functions.ts:42`) lets an employee generate their F&F statement, relieving and experience certificate, and no-dues certificate as soon as a settlement row exists. It never checks `status === 'settled'` or `isAlumniAccessActive`. An employee in their notice period can therefore produce a relieving certificate and see draft settlement figures before clearance and settlement. The database rule limiting reads to settled settlements is bypassed because the server uses the admin client.

### F57. Offboarding does not remove access

- Neither offboarding path disables the auth account or removes roles. `has_role()`, `is_admin()`, `requireHr` and the other server-side role checks read `user_roles` and never look at `employees.active` or `offboarding_status`.
- A settled alumnus with an HR or manager role is confined only by the client route guard; direct server-function calls still authorise. A departed HR Admin keeps full HR power until someone deletes their role by hand.
- `offboardEmployee` (People page) sets `active = false` and the exit date but leaves `offboarding_status = 'active'`, creates no settlement and skips the whole F&F lifecycle, so the two paths disagree. That person is not an "alumnus" to the route guard, so they keep the full app.
- `punchAttendance` only blocks `settled_and_archived`; a deactivated employee with a past `exit_date` can still punch, create work sessions and earn comp-off credit.

## P2

### F58. `is_admin()` still means "HR or manager"

`is_admin()` (0000) is `has_role(hr_admin) OR has_role(manager)`. It still guards the `work_shift_settings` write policy (0025, named "HR admins manage shift settings"), so managers can change the organisation's standard shift times, and it appears in the new `teams` read policy in 0033, so any manager can read every team, not only their own. The 0033 comment says "HR sees all".

### F59. Policy Thresholds are configuration with no effect

The settings page collects `policy_warning_threshold` per leave rule, and `leave-rules.functions.ts` stores it, but nothing reads it: there is no advisory flag in the approval inbox, nothing in the request flow. The glossary says WFH and On Duty thresholds alert approvers to deviations. Same pattern as F1 and F15.

### F60. Report screen problems that affect decisions

- The lock indicator is empty for team leads and managers. `payroll_runs` and `payslips` are HR-only under RLS, so `payrollRunsQuery` and `payslipRunEmployeeKeysQuery` return nothing for them, and locked cells look editable until a save fails.
- Month totals count only explicitly marked days, so they ignore the implicit week-off and holiday credit payroll gives and won't match the payslip.
- The CSV export writes names and codes unescaped apart from quoting, so a name beginning with `=`, `+`, `-` or `@` runs as a spreadsheet formula. The Excel export is unaffected.
- The bulk-apply progress bar is fake (`Math.floor(total / 2)` before the call).
- Future days are blocked only by `date <= today` in the browser; the server accepts any date (F26).

### F61. Check-in and check-out are implemented three ways

The Home cockpit's check-out writes `worked_minutes` uncapped, doesn't write `break_minutes`, and doesn't reset `auto_checked_out`; the Mark page's clock caps at `max_daily_hours` and stores breaks; the server punch creates the session with a server timestamp while the Mark-page clock uses the device clock. The same day can carry inconsistent hours depending on which button was used, and the HR dashboard shows the mismatch.

## P3

### F62. Team roster counts people who cannot be expected today

`TodayStatus` lists every `active` employee as "not marked", including people who have not joined yet, people on a scheduled week-off or company holiday, and anyone already exited but still active. It also offers the quick-mark action for them, which the server accepts (F26, F45). It treats any code in category "other" as leave.

### F63. Infrastructure detail exposed in the admin UI

`system-health.tsx` shows "01:15 UTC Daily (pg_cron)" as a hard-coded string. `CONTEXT.md` forbids naming `pg_cron` in admin screens, and the text will be wrong if the schedule changes (F16). The page selects its year with the device clock.

### F64. Unconditional "Tax Compliant" badge

`my-payslips.tsx` shows a pulsing green "Tax Compliant" chip on every employee's vault regardless of data. It is decoration that asserts something the app does not check, and the pulse conflicts with the motion rules in `CONTEXT.md`.

### F65. Payroll run screen defaults to the running month

`payroll-runs.tsx` initialises the month picker to the current month and sets no maximum, which makes F36 (finalizing a period that hasn't ended) the default path.

### F66. Two low-risk read gaps

`getFnfSettings`, `listClearanceCatalog` and `listLeaveRules` need only a login. The data is not sensitive (rules and gratuity parameters) and RLS already allows most of it, but it is inconsistent with the HR-only write functions next to them.

### F67. Date handling in the HR hours dashboard

`HrWorkHoursDashboard.stepDate` parses `YYYY-MM-DD` as UTC, adds days with local `setDate`, and formats with `toISOString()`. It is correct in IST but can land on the wrong day in a timezone behind UTC, which conflicts with ADR-0009's single operational timezone.

## Checked and fine (round 4)

- `payslips` RLS: HR, or the owner once the run is published. `payroll_runs` and `payroll_run_overrides` are HR-only.
- The settings page uses server functions (not browser writes) for profile, templates, leave rules, F&F settings and clearance catalog, all HR-gated on the server.
- `ChainIssues` diagnostics match `validateChain` and the sparse-stage logic.
- `WorkClock` (Mark page) checks Supabase errors before showing success.
- Offboarding page: the zero-admin guard and the pending-leave clean-up in `offboardEmployee` work as coded.
