# 0031: Statutory payroll, timekeeping, and separation gap resolutions

Date: 2026-12-01

We aligned operational workflows, labor law requirements, and calculation engines for unclosed sessions, overtime, mid-month salary revisions, separation payslips, half-day slots, sandwich leave, comp-off expiry, and tax proof verification.

## Status

Accepted (section 1 reversed by `0132_unconfirmed_day.sql`)

## Context

Core subsystems had conflicting behavior:

1. Auto-closed work sessions warned about Loss of Pay in the UI while payroll credited them as full Present days.
2. Overtime parameters existed in `salary_rules` but were disconnected from `computePayslip`.
3. Mid-month salary revisions could only be evaluated at one monthly rate.
4. F&F settlements risked duplicating active draft monthly payslips and omitting exit-month wages from statutory returns.
5. Cross-midnight shifts and multi-day leaves around weekends lacked explicit rules.
6. One attendance row per day blocked pairing a half-day punch with a half-day leave.
7. Tax declarations lacked a transition from provisional claims to HR-verified proofs.

## Decisions

1. **Incomplete punch lifecycle (reversed by `0132_unconfirmed_day.sql`).**
   - Original decision: auto-closed sessions downgraded `attendance_entries` to `INC` and deducted 0.5-day LOP if left unregularized at finalization.
   - Reversal (`0132_unconfirmed_day.sql`): auto-closed sessions no longer turn into `INC`. They stay open as Unconfirmed Days (`work_sessions.is_missing_punch = true`) until confirmed as `worked` (with actual times) or `absent`. Payroll refuses to finalize while any Unconfirmed Day falls in the period.

2. **Overtime allowance and statutory treatment (`0105`, `0124`).**
   - Overtime pay is `(Base Salary / 208 hours) * Overtime Multiplier * Approved Overtime Hours` and appears as `overtime_allowance` in gross pay (`0105_overtime_allowance_on_payslips.sql`).
   - Overtime is paid only after manager approval through `overtime_requests` (`0124_overtime_approval.sql`). Sessions closed automatically never generate overtime.
   - Overtime allowance counts toward ESIC wages and is excluded from EPF basic wages.

3. **Split-period weighted proration.**
   - Mid-month salary revisions split the period into sub-periods. Unpaid absences dock at the daily rate active on the date of absence.

4. **F&F synthesized separation payslips (`0108`).**
   - Finalizing an F&F settlement writes an immutable `payslips` row with `disbursement_channel = 'off_cycle_settlement'` and nullable `payroll_run_id` (`0108_fnf_synthesized_separation_payslip.sql`).
   - It purges duplicate draft payslips from active monthly runs, keeps exit-month wages in statutory returns (EPF ECR and ESIC), and stays excluded from regular month-end bank exports.

5. **Slot-based half-day attendance (`0110`, `0117`, `0135`).**
   - `attendance_entries` and `leave_requests` include `slot` (`full_day`, `first_half`, or `second_half`), with uniqueness on `(employee_id, date, slot)` (`0110_slot_based_half_day_attendance.sql`).
   - `transition_request` is slot-aware (`0117_transition_request_slot_conflict.sql`), and half-day leave consumes `0.5` day of leave balance (`0135_half_day_weight.sql`).

6. **Majority-hours shift rule and sandwich policy (`0104`).**
   - Cross-midnight sessions count toward the calendar date holding more than 50% of worked hours for week-off, holiday, and comp-off credit.
   - Intervening week-offs and holidays between approved leave dates follow `leave_rules.sandwich_rule_enabled` (`0104_configurable_sandwich_rule.sql`).

7. **Rolling comp-off validity (`0109`, `0144`, `0152`, `0153`).**
   - Comp-off credits expire after 90 days from the date worked, do not carry across year-end rollover, and are never encashable in F&F settlements.
   - `comp_off_credits` accepts status `'expired'` (`0109_comp_off_expiry_status.sql`), and `compoff-expiry-daily` runs daily via `pg_cron` (`0144_compoff_expiry_cron.sql`).
   - `0152_expire_stale_comp_off_credits.sql` (may not be applied in production yet) expires credits and deducts balances atomically.
   - `0153_rollover_leave_balances.sql` (may not be applied in production yet) runs annual leave rollover in one statement.

8. **Two-tier tax declaration lifecycle (`0112`).**
   - Declarations move from employee-entered figures (`declared_amount`) to HR-verified proofs (`verified_amount`, `proof_documents`, `verification_status`) before `company_profile.tax_verification_cutoff_date` (`0112_two_tier_tax_verification.sql`).

## Implementation status

- **Applied in:** migrations `0104`, `0105`, `0108`, `0109`, `0110`, `0112`, `0117`, `0124`, `0132`, `0135`, and `0144`, plus `0152_expire_stale_comp_off_credits.sql` (may not be applied in production yet) and `0153_rollover_leave_balances.sql` (may not be applied in production yet).

## Mostly absent full months (fixed 30-day divisor)

Added 30 December 2026, confirmed by the owner. One day is salary / 30.

- No unpaid days: the full salary, whatever the month's length.
- Unpaid days no more than payable days: the full salary less unpaid days / 30.
- Unpaid days more than payable days: payable days / 30. No payable day pays zero.
- Pay never drops as payable days rise. In a 31-day month the two rules would pay 15.5 payable days less than 15, so 15.5 pays the same as 15.
- A salary change inside the month uses each part's own day rate.
- These rules are for salary / 30 only. Other standard days, actual calendar days and actual working days are unchanged.
- Absent month: a person with at least one working day in the period, who was absent or on Loss of Pay on every one, with no day worked and no paid leave, gets no salary under any divisor. Week offs and holidays alone pay nothing. One day or half day worked or on paid leave brings them back. Work on a week off or holiday counts as worked. Overtime, one-off earnings and claims are not affected. Someone with no working day in their employed part of the period is not affected.
- No attendance: a run is not finalized while someone with a working day in the period has no approved attendance in it, until HR confirms that person ("Confirm no salary"). Days marked absent or on leave are attendance; days still waiting for approval are not approved. Calculating is not held, and a recorded zero salary covers the same person.
- Actual working days: someone who joins or is rehired part way through the period is paid for working days since then only, not for week offs on top. The default day rate (salary / 30) is not affected.
- Leave already taken as Loss of Pay does not use up later credits, whether HR marked it or it came through a request: payroll goes through the leave year month by month and counts as used at most what had been earned by then. Imported, typed and carried days count from 1 January.
