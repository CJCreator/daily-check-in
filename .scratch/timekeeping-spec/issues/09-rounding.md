Status: closed
Type: grilling
Decision: Option A — Configured in salary_rules and RuleParams (rounding_rule, rounding_threshold_minutes). Implemented in src/lib/worktime.ts via applyRounding supporting quarter_nearest, quarter_up, quarter_down, five_min, six_min, ten_min, and none on daily total worked minutes without mutating raw timestamps.

## Question

**Rounding Rules for Worked Hours**

Requirements: "Rounding rules for partial hours (e.g., 7.5h vs 7.55h)." Current: `worktime.ts` uses exact minutes (`cappedWorkedMinutes` returns integer minutes). Payroll `computePayslip` uses exact `scopedDays` (day weights).

**Decision needed**: Where to configure rounding, when to apply (punch vs daily total), what algorithms.

**Options**:

- **A) Configure in `RuleParams`, apply to daily total** (recommended):
  - Add to `RuleParams`: `rounding_rule` enum ('none' | 'quarter_up' | 'quarter_down' | 'quarter_nearest' | 'six_min' | 'five_min' | 'ten_min'), `rounding_threshold_minutes` (for 'quarter_up': minutes past quarter to round up).
  - Apply in `worktime.ts`: `computeDailyWorkedMinutes(sessions, rule)` returns rounded minutes. Punch timestamps remain exact for audit.
  - Payroll receives rounded hours via `TimekeepingSummary`.
  - Indian common: 15-min quarter-hour rounding (quarter_up or quarter_nearest).
- **B) Round at punch level**: Each check-in/out rounded to nearest 15min. Simpler but less accurate for total.
- **C) Per-code rounding**: Different rounding for overtime vs regular. Overcomplicated.

**Constraints**:

- Must not lose precision for audit (raw punches unchanged)
- Rounding applies after break deduction, before OT split
- Configurable per team via `salary_rules` inheritance
- `formatMinutes` display unaffected (shows exact)

**Impact**: `RuleParams`, `salary_rules` migration, `worktime.ts` rounding function, `TimekeepingSummary`, payroll input.
