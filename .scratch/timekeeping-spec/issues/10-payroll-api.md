Status: closed
Type: grilling
Decision: Option A — Defined TimekeepingSummary type and implemented getTimekeepingSummary(...) in src/lib/worktime.ts aggregating regular hours, overtime hours, night hours, scheduled hours, leave usage, mismatches, and working days for the Earnings & Deductions Engine.

## Question

**TimekeepingSummary API Contract for Payroll**

Requirements: "Feeds the Earnings & Deductions Engine with hours, attendance codes, and leave usage." Current `computePayslip` input: `approvedCodes: string[]`, `scopedDays: number`, `availableLeaveBalance?: number`, plus rule params. No hour-level data.

**Decision needed**: Define the `TimekeepingSummary` type that aggregates everything payroll needs, replacing/adjoining current input.

**Options**:
- **A) New `TimekeepingSummary` type passed to `computePayslip`** (recommended):
  ```ts
  type TimekeepingSummary = {
    // Attendance summary (from attendance_entries)
    attendanceSummary: Summary; // existing type from attendance.ts
    approvedCodes: string[];    // for backward compat
    
    // Hours summary (from work_sessions)
    regularHours: number;       // rounded, within scheduled
    overtimeHours: number;      // daily + weekly OT
    nightHours: number;         // hours in night window
    scheduledHours: number;     // per work_pattern
    
    // Leave usage (from leave_balances + attendance_entries)
    leaveUsed: Record<string, number>; // code -> days consumed this period
    leaveBalances: Record<string, number>; // code -> balance as of period end
    
    // Reconciliation flags
    mismatches: Array<{ date: string; expectedCode: string; actualCode: string }>;
    
    // Period metadata
    periodStart: string;
    periodEnd: string;
    workingDaysInPeriod: number;
    calendarDaysInPeriod: number;
  };
  ```
  - `computePayslip` signature adds optional `timekeeping?: TimekeepingSummary`; if provided, uses it instead of deriving from `approvedCodes`/`scopedDays`.
  - Backward compatible: existing callers pass `approvedCodes`/`scopedDays`.
- **B) Extend existing `computePayslip` input inline**: Add `workedHours`, `overtimeHours`, etc. as optional params. Simpler but less structured.
- **C) Separate payroll input function**: `computePayslipFromTimekeeping(summary, rule, baseSalary)`. Cleaner break but more refactor.

**Constraints**:
- Must not break existing payroll runs (snapshot `rule_snapshot` includes code treatments)
- `leaveUsed` must respect F50 (balance as of period end)
- `mismatches` feed `payroll_run.items_requiring_attention`

**Impact**: `payroll.ts` types, `computePayslip` signature, payroll run creation, server functions that build summary.