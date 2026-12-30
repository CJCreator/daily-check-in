# 0010: Cumulative leave accrual and calendar year rollover

We accrue leave monthly into a cumulative balance across the calendar year (January 1 to December 31) and roll over unused days up to an admin-configured cap into the next year.

## Status

Accepted (amended by ADR 0019)

## Context

Previously, the system enforced a single isolated monthly cap (`cl_monthly_allowance = 1`). An employee who took zero leave in January and two days in February received Loss of Pay for the second day. The system also lacked cumulative balance tracking, year-end lapses, and carry-forward rules.

## Considered options

1. **Isolated monthly allowance**: Keep the 1-day monthly cap with no banking. Rejected because employees could not take multi-day leave later in the year.
2. **Financial year reset (April to March) with full lapse**: Reset all balances to zero on March 31. Rejected in favor of the organization's calendar-year leave cycle.
3. **Calendar-year cumulative accrual with capped rollover**: Accrue monthly allowances into an active balance usable throughout the year. On December 31, roll over unused days up to the configured cap and lapse any excess.

## Consequences

- The original design added `leave_balances` (`accrued_days`, `used_days`, `carried_forward_days`, and `year`) and `salary_rules.max_cl_carry_forward`.
- ADR 0019 generalized this design to multi-code `leave_rules` and `(employee_id, code_id, year)` keys on `leave_balances` (migrations `0018` and `0039`).
- `computePayslip` evaluates Loss of Pay against the employee's cumulative available balance for the year up to the run period.
- Year-end rollover runs through `/api/public/cron/leave-rollover` and SQL RPC `0153_rollover_leave_balances.sql` (note: migration `0153` may not be applied in production yet).
- Next year's carried days follow the old year after the rollover too: an approval, cancellation, balance adjustment or December credit recalculates them and tells HR about each change, replacing a hand edit. The rollover also repairs rows that drifted, replacing a hand figure too and telling HR, and it is safe to run again. The January and February credit jobs repair drifted rows but leave a number HR set by hand.
- A balance HR imports, or whose earned or carried days HR changes, already includes its month (an import counts even when the number is unchanged): that month and earlier ones are recorded as credited with nothing added. A new carry limit, higher or lower, applies at the next year end: the rollover records the limit on each row (update 0172), and a later change to last year moves the carried days only within it. A row with no record never has its carried days raised once its year has begun. Someone who started last month and was added late gets that month too.
