Status: closed
Type: grilling
Decision: Option A — Added work_patterns table with pattern_type ('standard', 'compressed_4x10', 'compressed_9_80', 'flex_core', 'custom'), JSONB configuration, and effective date ranges (effective_from, effective_to) with RLS protection.

## Question

**Flexible Work Patterns (Compressed Weeks, Flex, Mid-Period Changes)**

Requirements: "Employees on flexible or compressed work weeks" + "mid-period join/exit" (already handled in payroll via `fullPeriod`). Current: per-employee `shift_start_time`/`shift_end_time`, team `week_off_pattern`. No support for 4x10, 9/80, flex core hours, or schedule changes mid-period.

**Decision needed**: Work pattern model supporting recurring schedules and mid-period transitions.

**Options**:

- **A) `work_patterns` table with JSON config** (recommended):
  ```sql
  CREATE TABLE work_patterns (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    employee_id uuid NOT NULL REFERENCES employees(id),
    pattern_type text NOT NULL, -- 'standard', 'compressed_4x10', 'compressed_9_80', 'flex_core', 'custom'
    config jsonb NOT NULL DEFAULT '{}', -- {core_start, core_end, flex_window, compressed_days: [1,2,3,4], off_day: 5}
    effective_from date NOT NULL DEFAULT CURRENT_DATE,
    effective_to date,
    created_at timestamptz NOT NULL DEFAULT now()
  );
  ```
  - `worktime.ts` reads active pattern for date, computes scheduled hours, expected check-in/out.
  - Mid-period change = new row with `effective_from` = change date.
  - Payroll `scopedDays` uses pattern to compute working days in period.
- **B) Extend `employees` with pattern columns**: Simpler but single pattern only, no history.
- **C) Team-level patterns only**: Less flexible, doesn't support individual arrangements.

**Constraints**:

- RLS: employee sees own, manager/HR sees team
- `isWeekOff` in `payroll.ts` must consult pattern for custom week-offs
- Overtime thresholds (Ticket 03) apply to pattern's scheduled hours
- Migration: existing employees get 'standard' pattern from current shift times

**Impact**: New table, migration, `worktime.ts` scheduled hours logic, `payroll.ts` working days calc, UI for pattern assignment.
