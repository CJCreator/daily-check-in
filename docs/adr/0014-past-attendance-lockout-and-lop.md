# 0014: Past Attendance Lockout and Automatic Loss of Pay

To eliminate retrospective attendance tampering, enforce accurate daily tracking, and ensure predictable monthly payroll processing, we decided to restrict past attendance modifications to managers and higher authorities prior to payroll generation, with any remaining un-marked working days automatically converted to Loss of Pay (LOP) during payroll calculation.

## Status

Accepted

## Context

Previously, the attendance system allowed employees to mark attendance on past dates without restriction or managerial oversight, leading to backfilled entries right before month-end and unreliable operational status records. Additionally, un-marked past dates had ambiguous semantics during payroll generation—neither clearly marked as present nor explicitly designated as loss of pay, requiring manual audit by HR.

## Considered Options

1. **Unrestricted Employee Backfilling (Status Quo)**: Allow employees to mark any past un-marked date at any time. Rejected because it eliminates accountability, hides absenteeism, and compromises audit integrity.
2. **Strict Daily Lockout with Zero Remediation**: Block all past date marking completely for everyone once midnight passes. Rejected because genuine technical outages, field assignments, or sickness can cause an employee to miss marking, requiring a legitimate administrative remedy.
3. **Manager-Only Past-Day Override with Pre-Payroll Cutoff and Automatic LOP**: Employees are restricted to marking today only. If an employee misses marking a day, only their direct Manager or HR Admin can update that past date. This override window remains open strictly until monthly payroll is generated for that period. Any un-marked working days remaining at the time of payroll calculation are automatically classified as Loss of Pay (LOP), reducing payable days.

## Consequences

- Employees can only mark attendance for the current date in the operational timezone (`Asia/Kolkata`).
- Past un-marked working days display a locked indicator for employees directing them to their manager.
- Managers and HR Admins can review and update past un-marked entries up until the draft payroll run is generated for that period.
- Amendment (correction window): the override window stays open while the period's payroll run is still a draft, not only until the draft is generated. A correction made on a draft period marks that run "needs recalculation" (`payroll_runs.needs_recalc`, migration 0134); the run screen shows a warning banner until the run is recalculated, which clears the flag. Finalised and published periods stay locked, including for withdrawing or superseding leave. If the flag column is not yet in the database, the correction still goes ahead without the flag.
- Payroll generation logic (`calculatePayrollRun`) automatically calculates un-marked working days within the period as Loss of Pay (LOP), docking payable days cleanly and transparently.
