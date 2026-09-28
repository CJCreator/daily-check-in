Status: closed
Type: grilling
Decision: Option A — Implemented reconcileWorkSessionsAndAttendance(sessions, attendanceEntries, rule) in src/lib/worktime.ts to detect mismatches between hour-level work sessions and day-level attendance status, exposing discrepancies in TimekeepingSummary.mismatches.

## Question

**Hours Reconciliation Contract**

Two systems track attendance: `attendance_entries` (day-level codes: P, CL, WO, etc.) and `work_sessions` (hour-level punches). Payroll currently consumes only `attendance_entries` via `approvedCodes[]`. Requirements: "Verify total hours reconcile between timekeeping and the hours sent to the earnings engine."

**Decision needed**: Define the reconciliation contract — when do they agree, when do they conflict, how to flag.

**Options**:

- **A) Derived attendance from punches + explicit contract** (recommended):
  - Rules: ≥ scheduled_hours × 0.75 → "P"; ≥ 4h → "HCL"; >0h → "P" (partial); 0h + no leave → "ABS" (absent).
  - `attendance_entries` remains source of truth for leave/holiday/week-off.
  - Reconciliation report: for each employee/day, compare `work_sessions` derived code vs `attendance_entries` code. Mismatch → flag in payroll run `items_requiring_attention`.
  - Payroll consumes both: `TimekeepingSummary` includes `attendance_summary` (from entries) + `hours_summary` (from sessions).
- **B) Single source of truth**: Derive `attendance_entries` entirely from `work_sessions` (cron job). Eliminates drift but loses explicit leave/holiday intent.
- **C) Manual reconciliation only**: No auto-derivation; HR reviews mismatch report before payroll lock.

**Constraints**:

- Leave/holiday/week-off must come from `attendance_entries` (approved requests)
- Partial day (e.g., 4h worked + 4h sick) needs both systems
- Payroll run must surface mismatches before finalization

**Impact**: New reconciliation function, `TimekeepingSummary` type, payroll run attention items, cron/report job.
