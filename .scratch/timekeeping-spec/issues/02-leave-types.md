Status: closed
Type: grilling
Decision: Option A — Extended attendance_codes with unified codes SL (Sick Leave), AL (Annual Leave), UL (Unpaid Leave), and ABS (Absent), with leave_rules managing per-team allowance and carry-forward rules. Implemented in migration 0049 and verified in payroll.ts and worktime.ts.

## Question

**Leave Type Unification**

Current system: `attendance_codes` (P, WO, PH, CL, WFH, LA, HCL, CCL, OD) with `payroll_treatment` enum. `leave_rules` table defines monthly_allowance, annual_quota, max_carry_forward per code/team. Missing: sick leave, annual leave, unpaid leave.

**Decision needed**: How to add missing leave types while keeping payroll engine unchanged (it already consumes `leave_deduction` treatment)?

**Options**:

- **A) Extend `attendance_codes` + `leave_rules`** (recommended): Add codes `SL` (Sick Leave), `AL` (Annual Leave), `UL` (Unpaid Leave) with `payroll_treatment = 'leave_deduction'`. Extend `leave_rules` with `leave_type` column (casual/sick/annual/unpaid) for distinct accrual logic. Sick leave: no carry-forward, may require medical cert. Annual leave: accrues monthly, carries forward. Unpaid: no accrual, pure deduction.
- **B) Separate `leave_types` table**: New table with accrual rules, entitlement, carry-forward policy; `attendance_codes` references `leave_type_id`. Cleaner separation but payroll engine needs join.
- **C) Configuration-only**: Keep codes as-is, distinguish leave types via `leave_rules.leave_type` enum only. Simpler but less explicit.

**Constraints**:

- `computePayslip` uses `summary.casual_leave` and `availableLeaveBalance` — must map new leave types correctly
- `leave_balance` table exists; new leave types need balance rows
- Approval chains already exist per code; new codes inherit workflow

**Impact**: Schema (attendance_codes, leave_rules, leave_balances), seed data, payroll balance computation, approval UI.
