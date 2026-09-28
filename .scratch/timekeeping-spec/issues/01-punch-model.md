Status: closed
Type: grilling
Decision: Option A — Extend `work_sessions` with `punch_sequence` column to support multiple punches per day while keeping `work_breaks` linked by `session_id`. Unique constraint updated to `(employee_id, date, punch_sequence)`. Preserves RLS policies and existing table bindings while updating `worktime.ts` and `WorkClock.tsx`.

## Question

**Punch Model Granularity**

The existing `work_sessions` table stores one check-in/check-out per employee per day with `work_breaks` for break/lunch tracking. The requirements call for "punch capture (in/out times, total hours, overtime)" with support for multiple punches per day (e.g., split shifts, mid-day exit/return).

**Decision needed**: How to model granular punches while leveraging existing infrastructure?

**Options**:

- **A) Extend `work_sessions` + `work_breaks`** (recommended): Add `punch_sequence` column to `work_sessions` to allow multiple rows per (employee_id, date), keep `work_breaks` linked by `session_id`. Update unique constraint from `(employee_id, date)` to `(employee_id, date, punch_sequence)`. Existing UI (`WorkClock.tsx`) evolves to show punch list.
- **B) Separate `punches` table**: New table `punches (id, employee_id, date, punch_type IN/OUT, timestamp, session_id)` linking to a parent `work_sessions` "day container". More normalized but adds join complexity.
- **C) Event-sourced punch log**: Append-only `punch_events` table, `work_sessions` becomes a materialized view. Maximum auditability but significant refactor.

**Constraints**:

- Must preserve existing RLS policies (`can_view_employee`)
- `WorkClock.tsx` currently assumes single session; must support punch list
- `work_breaks` already exists and works per-session
- Payroll reconciliation needs total worked minutes per day (sum across punches)

**Impact**: Affects schema, `worktime.ts` queries, `WorkClock.tsx`, payroll input aggregation.
