# 0023: Exit calculations, statutory gratuity, and leave encashment

Date: 2026-09-16

We parameterized leave encashment, notice-period recovery, and statutory gratuity in `fnf_settings`, with synthesized separation payslips and YTD tax withholding.

## Status

Accepted

## Context

Final settlements in India cover four calculations:

1. Prorated salary for days worked in the exit month.
2. Encashment of unused encashable leave balances.
3. Notice-period shortfall recovery or buyout.
4. Statutory gratuity under the Payment of Gratuity Act, 1972.

Companies vary on wage basis (Basic or Gross) and day divisor (26 or 30 days). Hardcoding these choices would violate ADR 0021.

## Decision

1. **Leave encashment parameterization.**
   HR configures defaults in `fnf_settings`:
   - `encashment_wage_basis`: `basic_only` (default) or `gross_salary`.
   - `encashment_divisor`: `standard_days` (from the team salary rule, such as 30 or 26), `calendar_days`, or `fixed_30_days`.
   - Formula: `Leave Encashment = Encashed Days * (Wage Basis / Divisor)`.
   - Only codes flagged `attendance_codes.is_encashable` (migration `0128_encashable_and_deadline.sql`) are encashed. Comp-off is never encashable.

2. **Notice-period shortfall and recovery.**
   - Each employee has `notice_period_days`, defaulted from `fnf_settings` and overridable per employee.
   - `Shortfall Days = max(0, Required Notice Days - Served Notice Days)`.
   - `fnf_settings.notice_divisor` (migration `0128_encashable_and_deadline.sql`) sets a separate divisor for notice recovery; `NULL` falls back to `encashment_divisor`.
   - Shortfall recovery is computed on Gross Salary and deducted as a pre-tax gross earnings adjustment.
   - HR can toggle **Waive notice recovery** with a required audit reason.

3. **Statutory gratuity engine.**
   - Tenure counts from `COALESCE(service_start_date, join_date)` (migration `0130_withdraw_rehire.sql`, `currentServiceStartDate` in `src/lib/onboarding.server.ts`):
     `Tenure (Years) = (Last Working Day - COALESCE(service_start_date, join_date)) / 365.25`.
   - Under the statutory rounding rule, continuous service over 6 months in the final year rounds up to a completed year.
   - When tenure meets `gratuity_min_years` (default `5.0`), gratuity is:
     `Gratuity = min(Statutory Cap, (15 * Last Drawn Basic Wage * Completed Years) / 26)`.
   - `fnf_settings` stores `gratuity_min_years` (default `5.0`), `gratuity_statutory_cap` (default ₹20,00,000), `gratuity_days_multiplier` (default `15`), and `gratuity_month_divisor` (default `26`).
   - HR can override gratuity eligibility for exits below 5 years.

4. **Year-to-date (YTD) TDS withholding.**
   - The engine sums YTD earnings and TDS from prior finalized payroll runs in the financial year.
   - Settlement TDS estimates remaining annual liability, with an HR adjustment field for investment proofs.

5. **Synthesized separation payslip.**
   - Finalizing an F&F settlement creates an immutable `payslips` row with `disbursement_channel = 'off_cycle_settlement'` and nullable `payroll_run_id` (migration `0108_fnf_synthesized_separation_payslip.sql`).

## Consequences

### Positive

- Exit calculations stay configurable in the database without code deploys.
- Pre-tax notice recovery avoids taxing wages the employee did not receive.
- Rehire tenure resets cleanly from `service_start_date` while preserving `join_date`.
- Synthesized separation payslips include exit-month wages in statutory returns without duplicating monthly draft runs.

### Trade-offs

- Settlement calculation must aggregate YTD earnings across prior runs in the financial year.

## Implementation status

- **Applied in:**
  - Migration `0019`: initial F&F tables and settings.
  - Migration `0108_fnf_synthesized_separation_payslip.sql`: `payslips.disbursement_channel` and nullable `payroll_run_id` for immutable off-cycle separation payslips.
  - Migration `0128_encashable_and_deadline.sql`: `attendance_codes.is_encashable`, `fnf_settings.notice_divisor`, and `fnf_settlements.final_dues_deadline`.
  - Migration `0130_withdraw_rehire.sql`: `employees.service_start_date` so gratuity uses `COALESCE(service_start_date, join_date)`.
- **Verified by:** `src/lib/fnf.ts` and the F&F invariant property tests.
- **Caveat:** If TDS alone exceeds the gross settlement, the shortfall is dropped instead of raised as a recovery demand. This awaits an owner decision.
