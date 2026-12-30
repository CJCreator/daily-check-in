# 0002: Employee offboarding and mid-period proration

We record `exit_date` on `employees`, bound `scopedDays` between `max(join_date, period_start)` and `min(exit_date, period_end)`, and cancel or reject pending leave requests when an employee exits.

## Status

Accepted (partially superseded by ADR 0022)

## Context

Previously, payroll prorated joiners using `join_date` but did not track `exit_date`. Marking a departing employee inactive (`active = false`) excluded them from `scopeEmployees` and dropped their earned wages for the month. Leaving them active turned post-exit days into unapproved Loss of Pay. Unresolved leave requests also blocked payroll runs.

## Considered options

1. **Dedicated off-cycle Final Settlement (FnF) runs**: Build a separate single-employee settlement workflow outside regular payroll. Rejected in phase 1 to avoid duplicating calculation engines and approval states.
2. **Manual HR overrides on standard runs**: Rely on HR to adjust Loss of Pay and pending leave blockers by hand. Rejected because manual overrides are error-prone and create wage compliance risk.
3. **Bounded `exit_date` scoping with request cleanup**: Include departing employees in the regular monthly run through `exit_date` and clear pending requests at offboarding.

## Consequences

- `employees` includes `exit_date: string | null`.
- `scopeEmployees` includes active employees and inactive employees whose `exit_date >= run.period_start`.
- `calculatePayrollRun` bounds `scopedDays` by `exit_date`.
- Offboarding withdraws future leave requests and rejects pending requests prior to exit.
- ADR 0022 reversed the phase-1 rejection of off-cycle FnF runs. The system now supports dedicated settlements with `fnf_settlements` and `offboarding_status`.
