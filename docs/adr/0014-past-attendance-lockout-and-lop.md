# 0014: Past attendance lockout and automatic Loss of Pay

We restrict employees to marking attendance for the current date only. Managers and HR Admins can correct past dates while a period has no finalized or published payroll run. Any remaining unmarked working days become Loss of Pay (LOP) during payroll calculation.

## Status

Accepted

## Context

Previously, employees could backfill past attendance dates without approval, obscuring absenteeism before month-end. Unmarked past dates also had ambiguous payroll meaning and required manual HR review to classify as present or Loss of Pay.

## Considered options

1. **Unrestricted employee backfilling**: Allow employees to mark any past date at any time. Rejected because it hides absenteeism and weakens audit integrity.
2. **Strict lockout with no override**: Block all past-date edits for everyone after midnight. Rejected because outages, field travel, or illness cause legitimate missed check-ins.
3. **Manager-only override through draft payroll plus automatic LOP**: Employees mark today only. Managers and HR Admins can correct past dates until the payroll run is finalized or published. Corrections on a draft period flag the run for recalculation, and remaining unmarked working days become LOP.

## Consequences

- Employees can mark attendance only for today in `Asia/Kolkata`.
- Past unmarked working days appear locked to employees with a prompt to contact their manager.
- Managers and HR Admins can edit past dates while the period's payroll run is absent or still in `draft` status. Finalized and published periods stay locked, including for withdrawing or superseding leave.
- A correction made inside a `draft` payroll period sets `payroll_runs.needs_recalc` (migration `0134`). The run screen displays a warning banner until HR recalculates the run and clears the flag. If that column is missing in the database, the correction still succeeds without setting the flag.
- `calculatePayrollRun` classifies remaining unmarked working days inside the period as Loss of Pay and deducts payable days accordingly.
