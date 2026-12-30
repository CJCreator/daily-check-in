# 0019: Generalized leave type allowances and earned comp-off

We added a `leave_rules` table, keyed `leave_balances` by attendance code, earned comp-off credits from verified non-working-day attendance, and added advisory policy warnings for remote work and field duty.

## Status

Accepted (amends ADR 0010)

## Context

ADR 0010 introduced cumulative annual leave balances, but tied every accrual and rollover setting to Casual Leave:

1. `salary_rules` stored hardcoded `cl_monthly_allowance` and `max_cl_carry_forward` columns.
2. `leave_balances` used `(employee_id, year)` without a `code_id`, so it tracked Casual Leave only.
3. Comp-off codes (`CCL` and `HCL`) had no balance checks, so users could spend unearned credits.
4. Adding new leave types (Earned Leave, Sick Leave, parental leave) or monthly warning caps on remote work (`WFH`) and field duty (`OD`) required schema migrations and code edits.

## Considered options

1. **Extend `salary_rules` columns.** Add `sl_allowance`, `el_allowance`, and `comp_off_quota` columns. Rejected. It creates sparse columns and requires a deploy for every new leave type.
2. **Add `leave_rules` and a per-code balance ledger.**
   - Create `leave_rules` with `id`, `code_id` (foreign key to `attendance_codes`), nullable `team_id` (for sparse overrides), `monthly_allowance`, `annual_quota`, `max_carry_forward`, `requires_balance_check`, and `policy_warning_threshold`.
   - Add `code_id` to `leave_balances` with the unique constraint `(employee_id, code_id, year)`.
   - Earn comp-off credits from approved attendance on a week-off or company holiday. Store credit lifecycle state in `comp_off_credits` (`pending`, `approved`, `rejected`, or `expired`).
   - Support advisory `policy_warning_threshold` values on non-leave codes such as `WFH` and `OD`. Show flags in the approval inbox without blocking manager approvals.

## Consequences

- HR manages leave allowances, quotas, and carry-forward limits per attendance code in **Policies**.
- Annual rollover and lapse rules apply per leave code.
- Comp-off consumption requires earned credits from verified non-working-day attendance.
- Remote work and field duty caps warn reviewers without blocking urgent approvals.

## Implementation status

- **Applied in:**
  - Migration `0018`: `leave_rules`.
  - Migration `0039`: `leave_balances` keyed by leave code and idempotent accrual.
  - Migration `0040`: comp-off deduplication.
  - Migration `0104_configurable_sandwich_rule.sql`: `leave_rules.sandwich_rule_enabled` for sandwich leave rules.
  - Migration `0109_comp_off_expiry_status.sql`: adds `expired` status to `comp_off_credits_status_check`.
  - Migration `0118_leave_accrual_daily_schedule.sql`: fixes monthly leave accrual to run at 00:10 IST on the 1st of every month.
  - Migration `0130_withdraw_rehire.sql`: adds `employees.service_start_date` and `employees.rehired_at`, enabling the rehire carry-forward floor in `src/lib/leave-balance.server.ts` so prior-stint balances do not roll into a new period of service.
  - Migration `0144_compoff_expiry_cron.sql`: registers the daily `compoff-expiry-daily` `pg_cron` job for `/api/public/cron/compoff-expiry`.
  - Migration `0152_expire_stale_comp_off_credits.sql` (may not be applied in production yet): expires stale comp-off credits and deducts balances in one transaction.
  - Migration `0153_rollover_leave_balances.sql` (may not be applied in production yet): runs annual leave rollover as one statement.
- **Verified by:** `tests/unit/wp4-leave-engine.test.ts` and `tests/unit/money-modules-coverage.test.ts`.
