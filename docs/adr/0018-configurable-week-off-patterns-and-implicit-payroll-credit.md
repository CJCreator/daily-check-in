# 0018: Configurable Week-Off Patterns and Implicit Payroll Auto-Credit

To eliminate the operational requirement for employees or managers to manually record attendance on weekends and prevent false Loss of Pay (LOP) penalties during payroll generation, we decided to parameterize the recurring working-week schedule in `salary_rules` (org default + team overrides) and automatically credit scheduled week-offs during payroll calculations and calendar displays.

## Status

Accepted

## Context

In the initial implementation, `WO` (Week Off) was seeded simply as an ordinary attendance status code in `attendance_codes`. There was no scheduled week-off logic:

1. `scopedDays` in `payroll.functions.ts` counted every calendar date between an employee's period start and end date.
2. While company holidays were auto-credited in memory via `codes.push("PH")`, no corresponding logic existed for week-offs.
3. Unless an employee manually logged in on Saturday and Sunday to punch `WO`, or a manager retrospectively recorded 8 weekend entries per employee per month, all un-marked weekend days were automatically converted to Loss of Pay (LOP), docking up to 8 days of pay per month.
4. Organizations and teams operate on different working cadences (e.g. corporate 5-day week, factory 6-day week, banking alternate 2nd/4th Saturdays).

## Considered Options

1. **Manual Marking (Status Quo)**: Require employees or managers to manually mark week-offs. Rejected because it causes massive administrative friction, user dissatisfaction, and frequent payroll calculation errors.
2. **Scheduled Materialization Cron**: Run a nightly background job to physically insert `WO` rows into `attendance_entries`. Rejected because it creates database table bloat (thousands of redundant rows each month), introduces points of failure if the cron job fails, and creates concurrency issues if an employee works on a weekend for comp-off.
3. **Configurable Week-Off Pattern in Salary Rules with Implicit Auto-Credit**:
   - Add `week_off_pattern` to `salary_rules` supporting standard presets (`five_day` [Sat/Sun], `six_day` [Sun only], `alternate_saturday` [2nd & 4th Sat + Sun]) and custom day-of-week bitmasks.
   - Support organization defaults with sparse team-level overrides (e.g. General team is 5-day; Operations team is 6-day).
   - Display scheduled week-offs as "Week Off" badges on calendar views (`/home`, `/mark`, `/report`) without requiring database entries.
   - During payroll generation (`computePayslip`), dynamically credit scheduled week-offs that lack explicit attendance entries as `week_offs` (`codes.push("WO")`).
   - If an employee actually punches attendance on a week-off (e.g. `P` or comp-off), the explicit entry takes precedence.

## Consequences

- Employees are not required to log in or record check-ins on non-working days.
- Payroll generation correctly distinguishes between legitimate un-marked working day absences (LOP) and standard week-offs without manual backfill.
- Teams with non-standard working weeks (such as 6-day work weeks) can configure their schedule without code changes.

## Implementation status (2026-09-29)

- **Applied in:** migration 0018 (`week_off_pattern`, `custom_week_off_days`). From-scratch replay of migrations 0000 to 0059 succeeds (`tests/integration/apply-migrations.test.ts`). Whether it is applied in production is confirmed only by `scripts/verify-production.sql`.
- **Verified by:** `isWeekOff` in `src/lib/payroll.ts`; the week-off patterns and the comp-off credit rule are exercised in `tests/unit/money-modules-coverage.test.ts`.
