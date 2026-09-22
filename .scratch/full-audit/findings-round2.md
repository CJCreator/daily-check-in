# Findings register, round 2 (continued audit): F15–F32

Continues `findings.md` (F1–F14). Same severity scale. "Reproduced" means I ran the real code or library and saw the output; everything else is read from source or migrations, not run against a live database.

Round 2 also reviewed the previously-uncommitted work, now committed as `2aaadca update 16`. The zod validator refactor is behavior-preserving or stricter. One latent quirk: `z.coerce.boolean()` parses `"false"`, `"no"` and `"0"` as `true` (reproduced). The holidays UI converts to real booleans first, so it is harmless today but bites any direct caller.

Retractions from round 1: "no `code_id` migration for `leave_balances`" (0018 adds it); `.kilo/` polluting lint (it is ignored); PUBLISH confirmation (it exists).

## P1

### F15. Multi-code leave balances contradict ADR-0019: one shared pool, wrong unique key

- ADR-0019 requires `leave_balances` unique on `(employee_id, code_id, year)`. Migrations 0012 and 0014 both create `UNIQUE (employee_id, year)`; 0018 only adds a `code_id` column. Nothing drops or widens the constraint.
- `leave-balance.server.ts:getOrInitializeLeaveBalance` falls back to "the general employee/year row" when no code-specific row exists. Every code (CL, CCL comp-off, new types) then reads and writes the same row: monthly allowances add into one pool and comp-off credits are spendable as casual leave. Inserting a truly separate per-code row would violate the unique key.
- `rolloverAnnualBalances` reads with `.maybeSingle()` per employee/year (errors if more than one row, so the employee is silently skipped) and upserts on `employee_id,year`, dropping `code_id`.
- Rollover caps carry-forward with `salary_rules.limit(1)` (an arbitrary team's row, not the org default and not `leave_rules.max_carry_forward` per code). The accrual fallback uses the same arbitrary `limit(1)`.
- Fix: widen the key by migration, per-code lookups without the fallback, rollover per code from the resolved leave rule. Needs your decision on splitting existing pooled balances.

### F16. Leave accrual/rollover are not idempotent, use UTC years, and their schedules are not in the repo

- `accrueMonthlyLeaveBalances` does `accrued + monthly_allowance` on every call with no per-month marker. A retry, manual run or double-fire credits twice.
- `rolloverAnnualBalances` upserts `accrued_days: 0, used_days: 0` for the target year. If January accrual ran first (it creates the row) or rollover is re-run mid-year, accrued and used days are zeroed: silent data loss.
- Both cron routes use `new Date().getFullYear()` (server UTC). ADR-0009 requires IST. A run at IST midnight on 1 Jan is still 31 Dec in UTC, so rollover computes the wrong year pair.
- `cron.schedule` appears only for the bulk-upload purge (0017). The accrual, rollover and work-session schedules are not in migrations or docs, so whether they run is unverifiable from the repo, although `docs/TECHNICAL-AUDIT-AND-REMEDIATION.md` marks them done.
- Fix: record each (employee, code, year-month) accrual, make rollover insert-only or marker-guarded, derive the year with `getCurrentYearInIst()`, commit the schedules as code.

### F17. Employees can self-approve any attendance code for today (server function and database)

- `punchAttendance` (`approvals.functions.ts:1297`) validates `mode` but never uses it, never checks that `codeId` is a self-punch code, and upserts `approval_state: "approved"`. An employee can pass a leave code (CL, PH, WO, HCL…) and skip the approval chain.
- The same hole exists below the app: RLS insert/update on `attendance_entries` (0013/0024/0030) only calls `can_edit_attendance`, which lets a user edit their own row for today. No trigger or check ties `approval_state` to the code's `requires_approval`, and the column default is `'approved'`. Direct PostgREST calls with the user's JWT can do the same.
- Not run against a live database.
- Fix: allow-list self-punch codes server-side; add a trigger or `WITH CHECK` so a non-manager write to a `requires_approval` code must be `pending`.

### F18. Managers can change statutory flags, exit fields and the reporting chain through column grants

- 0029 grants `authenticated` UPDATE on `is_pf_eligible`, `pf_capped`, `is_esi_eligible`, `exit_date`, `last_working_day`, `offboarding_status`, `active`, `status`, `email`, `reporting_manager_id`, `skip_level_manager_id`, `hr_contact_id`. The row policy (0007) is `can_manage_employee(id)`, which covers managers for their teams.
- `CONTEXT.md` reserves team and reporting assignments and compensation for HR/Admin. `offboardEmployee` correctly requires HR in the server function, but a manager's direct API call is not limited. Setting `skip_level_manager_id` also grants that person `can_override` on the employee's attendance.
- `onboardUser` accepts arbitrary `reportingManagerId` / `skipLevelManagerId` / `hrContactId` from a manager, unvalidated.
- Fix: narrow the UPDATE grant to fields managers legitimately edit, or route writes through HR-checked server functions; validate assignee ids.

### F19. `scripts/backup-db.ts` silently truncates at 1,000 rows and writes unignored plaintext PII

- Each table is read with one `select("*")` and no pagination. PostgREST returns at most 1,000 rows by default, so `attendance_entries` is cut after roughly 33 employees × 30 days while the script prints `OK (1000 rows)`.
- Output goes to `./backups/`, which is not in `.gitignore`. It holds PAN/UAN, base salary and payslip data.
- The table list omits `audit_logs`, `fnf_*`, `company_profile`, `leave_rules`, `work_sessions`, `notification_templates`, `cron_*`. I found no restore script or runbook; `docs/runbooks/` only has admin recovery. ADR-0011 presents this as the disaster-recovery path.
- Fix: paginate with `.range()`, compare against `count: "exact"`, ignore `backups/`, document handling or encrypt, extend the table list, add a restore procedure.

### F20. Holiday Excel import saves every date one day early on an IST machine (Reproduced)

- `holidays.tsx:152-163` reads with `cellDates: true` and the default `sheet_to_json`, then `dateVal.toISOString().slice(0, 10)`. SheetJS returns a JS `Date` at 23:59:50 the previous day in IST, so `toISOString` gives the previous UTC date.
- Repro (same options, library from `node_modules`, on this IST machine): a cell holding 2026-01-26 imports as `2026-01-25`. With `TZ=UTC` it is correct. Bulk onboarding uses `raw: false, dateNF` and is unaffected. I did not drive the UI.
- Impact: every Excel-imported holiday lands a day early. The payroll guardrail only protects already-locked periods.
- Fix: read with `raw: false, dateNF: "yyyy-mm-dd"` as `bulk-upload.ts` does, and add a test under an IST timezone.

## P2

### F21. Alumni Vault 90-day window is only enforced for the F&F sheet

`CONTEXT.md` defines a 90-day read-only vault for payslips, F&F sheets and certificates. Only `getMyFnfSettlement` (`fnf.functions.ts:77-100`) calls `isAlumniAccessActive`. `payslipDownloadUrl` (`payroll.functions.ts:903`), the payslip RLS and storage policies and the route guard check only ownership and published status, so an archived alumnus keeps payslip access indefinitely.

### F22. Finalize freshness guard misses deletions and non-attendance changes

`finalizePayrollRun` compares `attendance_entries.updated_at > calculated_at`. A deleted entry leaves nothing to compare (`overrideAttendanceEntry` with `codeId: null` deletes the row), and base-salary, join/exit-date and holiday edits after calculation are not checked at all. Stale payslips can be finalized without warning.

### F23. `rule_snapshot` is narrower than documented

`CONTEXT.md` says the snapshot includes leave allowances and custom deduction labels. `createPayrollRun` snapshots only `salary_rules` (org + teams). `publishPayrollRun` reads the live `company_profile` for labels, disclaimer and legal name.

### F24. No database guard against duplicate or overlapping payroll runs

`createPayrollRun` checks for existing and overlapping runs in application code, then inserts. There is no unique or exclusion constraint (only non-unique indexes), and a plain unique index would not cover `team_id IS NULL`. A double click or two HR users can create duplicates.

### F25. F&F prorated salary ignores attendance and repeats the February pattern

`fnf.functions.ts:~547` pays `min(standardDays, day-of-LWD) / standardDays` of base salary with no Loss of Pay, unmarked days or unpaid leave, unlike monthly payroll. An LWD of 28 Feb pays 28/30 (same class as F2). The new double-payment guard in `2aaadca` only checks draft runs for the exit month; a run finalized between drafting and settling is not re-checked at settlement.

### F26. `overrideAttendanceEntry` lacks basic guards

`approvals.functions.ts:933`: `date` is not format-validated, future dates are not blocked (ADR-0009 requires presence codes ≤ today), `codeId` is not checked against existing or allowed codes, and nothing stops the caller editing their own record (a team lead or manager can backfill or delete their own attendance and withdraw their own leave request). `batchOverrideAttendanceEntries` (`:1096-1296`) was not read.

### F27. No password recovery path; password rules are client-side only

There is no forgot/reset flow anywhere (no `resetPasswordForEmail`, nothing in docs). `resendInvitation` refuses non-pending employees, so a locked-out active employee has no route except the Supabase dashboard. `validatePasswordComplexity` runs only in the browser (`set-password.tsx`, `auth.tsx`); `supabase.auth.updateUser` can be called directly, and `supabase/config.toml` sets no password policy. The `mark_first_login` RPC error is ignored, so a user can stay "pending" after setting a password.

### F28. Approval Sweep auto-approval is multi-step and non-atomic

`chain-flow.server.ts` sets status `approved`, syncs, then calls `recordLeaveConsumption`. If consumption throws (its retry loop gives up after 10 concurrent attempts), the request stays approved with no balance deduction and the exception aborts the rest of that sweep run.

### F29. Comp-off credit guard is check-then-act and hard-codes codes

`creditCompOffIfEligible` reads an `audit_logs` marker, credits, then writes the marker, so two concurrent punches can both credit. Eligible codes are hard-coded `["P","WFH","OD"]`, and the comp-off code is `compOffCodes?.[0]` among `CCL`/`CO`. The marker write goes through `recordAuditLog`, which drops failed writes (F5).

## P3

### F30. Payslip PDFs replace every non-ASCII character with `?`

`pdf.server.ts:escapeText` corrupts accented or Indic names, non-ASCII company names and the ₹ sign on legal documents.

### F31. The test suite gives false confidence in places

- `e2e/03-standard-leave-approval.spec.ts` wraps every step in `if (await isVisible())` and its final assertion accepts the text "Requests", so it passes when nothing works. `08` covers four employee URLs and one team-lead URL.
- `a11y/accessibility.spec.ts` disables `color-contrast`, although `CONTEXT.md` promises WCAG AA contrast, and scans six screens.
- `real-db-policies.test.ts` live tests skip without `TEST_DATABASE_URL`. Its static tests regex the migration text, so they cannot catch F3 (a service-role server function), F17 or F18.
- The e2e and a11y specs were not run.

### F32. Smaller UX and convention items

- 46 uses of `text-[9px]`/`text-[10px]` against the 11px minimum in the typographic scale (17 in `HrWorkHoursDashboard.tsx`).
- The idle timeout (`AppShell.tsx`) tracks activity per tab, so an idle second tab signs out the whole session while the user is active in another. It is client-side only; tokens stay valid until they expire.
- `employees_.offboarding.tsx:129-130` default resignation and LWD dates use UTC `toISOString()`, off by one before 05:30 IST.
- Gratuity eligibility (`computeCompletedYears`) compares rounded-up years to the 5-year minimum, so 4y7m qualifies. HR/legal should confirm the intended rule.
