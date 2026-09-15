# 0002: Employee Offboarding and Mid-Period Pro-ration

To accurately pay departing employees without creating ghost payroll blockers, we decided to record an `exit_date` on the `employees` record, bound payroll `scopedDays` between `max(join_date, period_start)` and `min(exit_date, period_end)`, settle final pay through the standard monthly payroll run, and automatically cancel or reject outstanding leave requests upon offboarding.

## Status

Accepted

## Context

The system previously pro-rated payable days for joiners using `join_date`, but had no concept of an `exit_date` or employee departure. If an employee was marked inactive (`active = false`), they were completely omitted from payroll runs by `scopeEmployees`, forfeiting their earned wages for that month. If left active, all dates following departure were penalized as unapproved absence (Loss of Pay). Furthermore, unresolved leave requests left by departing employees blocked entire payroll runs.

## Considered Options

1. **Dedicated Off-Cycle Final Settlement (FnF) runs**: A separate workflow and run type for single-employee settlements outside regular payroll. Rejected for phase 1 to avoid duplicating calculation engines and payroll approval states.
2. **Manual HR overrides on standard runs**: Relying on HR to manually override Loss of Pay and pending leave blockers for leavers. Rejected because it is error-prone, risks wage compliance violations, and requires recurring manual intervention.
3. **Formal `exit_date` bounded scoping with auto-cleanup**: Include leavers in the regular monthly payroll run scoped strictly up to their `exit_date`, while auto-clearing pending requests at offboarding time.

## Consequences

- `employees` table requires an `exit_date: string | null` column.
- `scopeEmployees` will include active employees as well as inactive employees whose `exit_date >= run.period_start`.
- `calculatePayrollRun` calculates `scopedDays` bounded by `exit_date`.
- Offboarding an employee triggers an automated cleanup: withdrawing future leave requests and rejecting pending requests prior to exit.
