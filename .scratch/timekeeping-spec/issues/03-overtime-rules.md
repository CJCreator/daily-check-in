Status: closed
Type: grilling
Decision: Option A — Extended RuleParams and salary_rules with daily OT threshold (9.0h), weekly OT threshold (48.0h), OT multiplier (2.0), night shift window (22:00–06:00), and night premium multiplier (1.25). Computed in worktime.ts via computeOvertimeAndNightHours(sessions, rule).

## Question

**Overtime, Shift Differential, Night Premium Rules**

Current `salary_rules` (RuleParams) has no overtime configuration. `worktime.ts` computes `cappedWorkedMinutes` with `max_daily_hours` but no overtime tiering. Requirements: daily/weekly OT thresholds, multipliers, night-shift premium %, shift differentials.

**Decision needed**: Where to configure, how to compute, how to feed payroll.

**Options**:

- **A) Extend `RuleParams` + compute in `worktime.ts`** (recommended): Add to `RuleParams`: `ot_daily_threshold_hours` (default 9), `ot_weekly_threshold_hours` (default 48), `ot_multiplier` (default 1.5), `night_shift_start`/`night_shift_end` (default 22:00–06:00), `night_premium_percentage` (default 10), `shift_differential_percentage` (default 0). `worktime.ts` exports `computeOvertime(sessions, rule)` returning `{ regular_hours, ot_hours, night_hours }`. Payroll receives these via `TimekeepingSummary`.
- **B) Separate `overtime_rules` table**: Per-team overrides with effective dates. More flexible but adds table.
- **C) Hardcode in `worktime.ts` with env overrides**: Simpler but not configurable per team.

**Constraints**:

- Team-inheritable via `salary_rules` (org default + team override)
- Weekly OT requires aggregating across Mon-Sun or configured week start
- Night hours = intersection of worked time with night window
- Shift differential = % premium for non-standard shifts (e.g., graveyard)

**Impact**: `salary_rules` schema, `RuleParams` type, `worktime.ts` new exports, `TimekeepingSummary` type, payroll input.
