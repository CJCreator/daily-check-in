# 0018: Configurable week-off patterns and implicit payroll credit

We parameterized the recurring weekly schedule in `salary_rules` (organization default with team overrides) and auto-credited scheduled week-offs during payroll calculation and calendar rendering.

## Status

Accepted (interacts with `0104_configurable_sandwich_rule.sql`)

## Context

In the initial schema, `WO` (Week Off) was an ordinary attendance code in `attendance_codes` with no schedule logic:

1. `scopedDays` in `payroll.functions.ts` counted every calendar date between an employee's period start and end date.
2. Company holidays were auto-credited in memory via `codes.push("PH")`, but week-offs were not.
3. Unless an employee punched `WO` every weekend, or a manager backfilled weekend rows, unmarked weekend days became Loss of Pay (LOP).
4. Teams follow different work weeks, such as a 5-day corporate week, a 6-day operations week, or alternate 2nd and 4th Saturdays.

## Considered options

1. **Manual marking.** Require employees or managers to mark week-offs. Rejected. It creates heavy manual work and payroll errors.
2. **Scheduled materialization cron.** Insert `WO` rows into `attendance_entries` nightly. Rejected. It bloats the table, breaks if a job fails, and conflicts with weekend comp-off punches.
3. **Configurable week-off pattern with implicit auto-credit.**
   - Add `week_off_pattern` and `custom_week_off_days` to `salary_rules` with presets (`five_day` for Saturday and Sunday, `six_day` for Sunday, `alternate_saturday` for 2nd and 4th Saturdays plus Sunday) and custom day-of-week sets.
   - Support an organization default with sparse team overrides.
   - Show scheduled week-offs as **Week Off** badges on `/home`, `/mark`, and `/report` without inserting database rows.
   - In `computePayslip`, credit unmarked scheduled week-offs as `WO` (`codes.push("WO")`).
   - Treat explicit attendance entries on a scheduled week-off (such as `P` or comp-off) as taking precedence over the implicit credit.

## Consequences

- Employees do not check in on non-working days.
- Payroll distinguishes unmarked working-day absences (LOP) from scheduled week-offs without backfill rows.
- Teams configure non-standard schedules without code changes.
- When `leave_rules.sandwich_rule_enabled` is `true` (migration `0104_configurable_sandwich_rule.sql`), intervening week-offs and holidays between approved leave dates count as deducted leave days instead of paid rest days.

## Implementation status

- **Applied in:** migration `0018` (`week_off_pattern`, `custom_week_off_days`) and migration `0104_configurable_sandwich_rule.sql` (`leave_rules.sandwich_rule_enabled`).
- **Verified by:** `isWeekOff` in `src/lib/payroll.ts` and tests in `tests/unit/money-modules-coverage.test.ts`.
