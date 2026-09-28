Status: closed
Type: grilling
Decision: Option A — Added is_missing_punch and exception_resolved columns to work_sessions, seeded ABS (Absent) code in attendance_codes, and flagged zero-hour sessions for manager review and resolution.

## Question

**Missing Punch Handling & Manager Override**

Requirements: "Missing punches requiring manager override or manual hours entry." Current: `work_sessions` has `check_in_at`/`check_out_at`; if no row exists for employee/date, nothing recorded. `attendance_entries` may have code (e.g., CL) but no punch data.

**Decision needed**: Detection, flagging, and resolution workflow for missing/incomplete punches.

**Options**:

- **A) Flag in `work_sessions` + auto-create ABS attendance + manager resolves** (recommended):
  - Detection: Cron job (or trigger) after shift end + grace period: if no `work_sessions` row for employee/date (and not week-off/holiday/leave), insert `work_sessions` row with `check_in_at = NULL`, `check_out_at = NULL`, `missing_punch_flag = true`, `status = 'missing'`.
  - Auto-create `attendance_entries` with code `ABS` (Absent, `payroll_treatment = 'unpaid_loss_of_pay'`, requires_approval = true).
  - Manager sees missing punches in dashboard → can:
    - Approve `ABS` (employee truly absent)
    - Override: enter manual check-in/out → updates `work_sessions`, changes attendance code to `P` (or derived), clears flag
    - Link to leave request (retroactive CL/SL)
  - Correction workflow (Ticket 04) used for manual entry approval.
- **B) Soft flag only**: No auto-absent; manager manually adds attendance entry. Less automated.
- **C) Employee self-declare**: Employee sees missing punch badge, submits explanation. Manager approves.

**Constraints**:

- Must not create `ABS` on week-offs, paid holidays, approved leave days
- Grace period configurable in `salary_rules` (e.g., `missing_punch_grace_hours` default 2)
- RLS: employee sees own missing punches; manager/HR sees team
- Payroll run must not finalize with unresolved missing punches (block or flag)

**Impact**: Cron/server function, `work_sessions` new columns (`missing_punch_flag`, `status`), `attendance_codes` seed `ABS`, dashboard UI, payroll run validation.
