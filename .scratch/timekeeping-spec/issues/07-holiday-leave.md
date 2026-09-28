Status: closed
Type: grilling
Decision: Option A — Paid holiday precedence rule established: when an employee has an approved leave request on a gazetted public holiday (PH), holiday takes precedence and does not deduct from the employee's leave balance.

## Question

**Public Holiday Interaction with Approved Leave**

Requirements: "Public holidays falling within an approved leave period." Current: `PH` (Paid Holiday) is payable category in `attendance.ts`. Leave codes (`CL`, `SL`, `AL`) deduct from balance via `leave_deduction` treatment.

**Decision needed**: When an approved leave day falls on a paid holiday, does it consume leave balance?

**Options**:

- **A) Holiday wins: leave not deducted, day becomes PH** (recommended):
  - Rule: If `attendance_entries` has leave code (CL/SL/AL) on a date that is a `PH` (per `holidays` table), the leave balance is NOT decremented; attendance code for payroll is treated as `PH`.
  - Implementation: `leave_balance` accrual/consumption logic checks `holidays` table before decrementing. `computePayslip` sees `PH` code (payable, no leave balance impact).
  - Edge case: Half-day leave on holiday → full day PH, no balance deduction.
- **B) Leave wins: balance deducted even on holiday**: Configurable per leave type (e.g., annual leave consumes, sick leave doesn't).
- **C) Split by leave type**: Casual/sick leave don't deduct on holidays; annual leave does (configurable).

**Constraints**:

- `holidays` table exists with `date`, `type` (statutory/optional), `is_paid`
- Leave approval workflow already creates `attendance_entries` with leave code
- Balance consumption happens at approval time (or payroll run time per F50)

**Impact**: Leave balance consumption logic (server function), `attendance.ts` category resolution, payroll run preview.
