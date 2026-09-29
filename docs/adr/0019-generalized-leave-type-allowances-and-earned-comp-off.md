# 0019: Generalized Leave Type Allowances and Earned Comp-Off

To eliminate hardcoded assumptions that Casual Leave is the sole budgeted leave type, enable HR to define quotas and rollover rules for any attendance code without code modifications, and prevent unearned comp-off consumption, we decided to introduce a dedicated `leave_rules` table, upgrade the `leave_balances` ledger to track balances per attendance code, implement earned-on-attendance comp-off credits, and establish advisory policy thresholds for remote work.

## Status

Accepted (Amends ADR 0010)

## Context

ADR 0010 established cumulative annual leave balances, but coupled all accrual and rollover parameters directly to Casual Leave:

1. `salary_rules` contained hardcoded columns `cl_monthly_allowance` and `max_cl_carry_forward`.
2. `leave_balances` stored a single composite key `(employee_id, year)` without a `code_id`, permanently binding balance tracking to Casual Leave.
3. Other seeded leave types like Comp-Off (`CCL`, `HCL`) had no quota or balance checks, allowing arbitrary consumption without verifying if the employee actually worked on a non-working day.
4. Organizations frequently introduce new leave types (Earned Leave, Sick Leave, Paternity/Maternity Leave) or need monthly policy caps on remote work (WFH) and field duty (OD). Under the previous schema, supporting any new leave allowance required a database migration and payroll engine code rewrite.

## Considered Options

1. **Monolithic Salary Rules Columns (Status Quo Extended)**: Keep adding hardcoded columns to `salary_rules` (`sl_allowance`, `el_allowance`, `comp_off_quota`). Rejected because it scales poorly, creates sparse empty columns, and requires developer releases for every new leave type.
2. **Dedicated `leave_rules` Table with Multi-Code Ledger**:
   - Create `leave_rules` table: `id`, `code_id` (FK to `attendance_codes`), `team_id` (nullable for sparse overrides), `monthly_allowance`, `annual_quota`, `max_carry_forward`, `requires_balance_check`, `policy_warning_threshold`.
   - Upgrade `leave_balances` to include `code_id` with composite unique constraint `(employee_id, code_id, year)`.
   - Implement an Earned-on-Attendance credit model for Comp-Off: working on an approved Week Off or Company Holiday accrues compensatory credits in the employee's `leave_balances` row for `CCL`/`HCL`.
   - Non-leave codes (like WFH/OD) support advisory `policy_warning_threshold`s, surfacing visual flags in the approval inbox when employees exceed monthly policy recommendations without hard-blocking emergency manager approvals.

## Consequences

- HR Admins can self-serve all leave allowances, quotas, and carry-forward limits directly across any attendance status code via the Policies workspace.
- Multi-code leave balances are tracked accurately with annual rollover and lapse enforcement per leave category.
- Comp-off consumption is grounded in verified attendance on non-working days.
- Remote work policies are observable and auditable without rigid operational lockouts.

## Implementation status (2026-09-29)

- **Applied in:** migration 0018 (`leave_rules`), 0039 (balances keyed by leave type, idempotent accrual), 0040 (comp-off de-duplication). From-scratch replay of migrations 0000 to 0059 succeeds (`tests/integration/apply-migrations.test.ts`). Whether it is applied in production is confirmed only by `scripts/verify-production.sql`.
- **Verified by:** `tests/unit/wp4-leave-engine.test.ts`, `tests/unit/money-modules-coverage.test.ts`; monthly accrual and annual rollover run from the `pg_cron` schedules of 0039 and are visible in System Health (N8).
