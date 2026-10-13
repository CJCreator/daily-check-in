# Issue 14: Attendance & Punch Correction Request Dialog

> **Label:** `wayfinder:task`  
> **Parent:** Timekeeping Spec - Wayfinder Map  
> **Status:** Closed ✅  
> **Decision:** Specified employee and manager correction dialog interfacing with immutable `work_session_corrections` table and supervisor review in `/team`.

---

## 1. Problem Statement & Functional Requirements

Employees occasionally forget to clock in/out, experience connectivity drops, or enter incorrect break intervals. Modifying raw historical punches directly violates audit compliance.
- System requires a formal **Correction Request Dialog**:
  - Raw punch logs remain immutable.
  - Correction requests are captured in `work_session_corrections`.
  - Requires supervisor approval before hours are reconciled into the payroll run.

---

## 2. Modal UI Specification

### 2.1 Employee Submission Modal
- **Trigger:** Accessible from `/mark` (clicking any past day card) or `/work-hours`.
- **Form Fields:**
  - Date (pre-filled or selector constrained to unlocked historical dates).
  - Correction Type: `Missed Check-In`, `Missed Check-Out`, `Break Adjustment`, or `Full Day Re-time`.
  - Proposed Check-In Time & Proposed Check-Out Time (IST 24h format).
  - Break Duration Deduction (minutes).
  - Mandatory Justification / Reason Note ($\ge 10$ characters).
- **Validation:**
  - Cannot specify future dates.
  - Check-out must be after check-in.
  - Total elapsed duration cannot exceed the 10-hour daily cap without overtime authorization.

### 2.2 Manager Approval & Ledger Application
- Pending requests appear in the supervisor's inbox on `/team` under "Punch Corrections".
- Upon manager approval:
  - Updates `work_session_corrections` status to `'approved'`.
  - Marks `is_missing_punch = false` and `exception_resolved = true` on `work_sessions`.
  - Emits audit log entry in `public.audit_logs`.
