Status: closed
Type: grilling
Decision: Option A — Created dedicated work_session_corrections table with immutable audit history, requested check-in/out timestamps, break minutes, reason text, status ('pending', 'approved', 'rejected'), and approver ID. Governed by RLS policies for involved employee and managers.

## Question

**Immutable Audit Log with Correction Workflow**

Requirements: "Ensure punch records are immutable once posted (no deletion, only correction with approval)." Current `work_sessions` allows UPDATE by managers. Need explicit correction trail: original values, corrected values, approver, reason, timestamp.

**Decision needed**: Correction table design and approval integration.

**Options**:

- **A) `work_session_corrections` table with approval chain** (recommended):
  ```sql
  CREATE TABLE work_session_corrections (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    session_id uuid NOT NULL REFERENCES work_sessions(id),
    field_changed text NOT NULL, -- 'check_in_at', 'check_out_at', 'break_minutes', etc.
    old_value jsonb NOT NULL,
    new_value jsonb NOT NULL,
    reason text NOT NULL,
    requested_by uuid NOT NULL REFERENCES employees(id),
    requested_at timestamptz NOT NULL DEFAULT now(),
    status text NOT NULL DEFAULT 'pending', -- pending, approved, rejected
    approved_by uuid REFERENCES employees(id),
    approved_at timestamptz,
    approval_chain_id uuid REFERENCES approval_chains(id) -- reuse existing approval infra
  );
  ```
  Manager submits correction → routes through approval chain → on approval, `work_sessions` row updated, correction recorded.
- **B) Append-only `work_sessions` with `supersedes_id`**: New row per correction, `is_current` flag. Full history but complex queries.
- **C) Trigger-based audit log (`pg_audit` or custom trigger)**: Auto-log all changes to `audit_log` table. Simpler but no approval gate.

**Constraints**:

- Must integrate with existing `approval_chains` per team
- RLS: only HR/manager can request/approve corrections
- Payroll reconciliation must use corrected values (latest approved)
- `work_breaks` corrections also needed

**Impact**: New table, migration, approval integration, `worktime.ts` queries use latest approved values, UI for correction request/review.
