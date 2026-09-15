# 0010: Cumulative Leave Accrual and Calendar Year Rollover

To support fair leave consumption throughout the year, we decided to transition from isolated monthly leave allowances to a cumulative annual leave balance accrued monthly across the Calendar Year (January 1 – December 31), with an admin-configurable cap on the number of unused days allowed to roll over into the subsequent year.

## Status

Accepted

## Context

The previous system enforced a strict monthly cap (`cl_monthly_allowance = 1`). If an employee took zero leave in January and two days in February, the second day was penalized as Loss of Pay in February, regardless of perfect historical attendance. Furthermore, the codebase had no mechanism to track cumulative balances, year-end lapses, or carry-forward rules across calendar or fiscal boundaries.

## Considered Options

1. **Strict Isolated Monthly Allowance (Status Quo)**: Retain 1-day monthly limit without banking. Rejected as overly rigid for employees needing multi-day leaves later in the year.
2. **Financial Year Reset (Apr–Mar) with Pure Lapse**: Standard statutory accounting cycle where all leave resets to zero on March 31. Rejected in favor of the company's preferred calendar-year cycle.
3. **Calendar Year (Jan–Dec) Cumulative Accrual with Capped Rollover**: Employees accrue their monthly allowance into an active balance. Unused balance is consumable in subsequent months within the same calendar year. On December 31, an admin-defined maximum (`max_cl_carry_forward`) rolls over into the new year, while any excess lapses.

## Consequences

- Introduction of a `leave_balances` ledger or employee balance tracking columns (`accrued_days`, `used_days`, `carried_forward_days`, `year`).
- `salary_rules` introduces `max_cl_carry_forward: number` (default e.g. 3 days).
- `computePayslip` evaluates Loss of Pay based on cumulative available leave balance for the year up to the run period, rather than comparing against single-month allowance alone.
- An annual automated sweep on December 31 / January 1 closes the calendar year, applies the rollover cap, and initializes new balances.
