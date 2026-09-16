# Audit skip-level override interactions and audit logs

Type: research
Status: resolved
Blocked by: none

## Question

Confirm how the skip-level override (`can_override`) interacts with normal team scoping when a skip-level manager and a regular manager could both act on the same employee — is there any conflict, precedence ambiguity, or double-counting in audit logs?

## Answer

### 1. `can_override` Mechanics & Prerequisites

- **Definition** (`drizzle/migrations/0011_skip_level_override.sql` lines 1–13): Evaluates `EXISTS (SELECT 1 FROM employees e WHERE e.id = _employee_id AND e.skip_level_manager_id IS NOT NULL AND e.skip_level_manager_id = public.current_employee_id())`.
- **Database Permissions Granted**:
  - `public.can_view_employee` (`0011_skip_level_override.sql` line 37): Adds `OR public.can_override(_target_employee_id)`, allowing read access to the target employee, their leave requests, and request events.
  - `public.can_edit_attendance` (`0013_past_lockout_and_tl_access.sql` line 41): Adds `OR public.can_override(_employee_id)`, granting direct INSERT/UPDATE/DELETE access to `attendance_entries` prior to payroll finalization.
- **Application Logic** (`src/lib/approvals.functions.ts` lines 447–513 `overrideLeaveRequest`):
  - Can step in **immediately at any stage** of a `pending` request. There is no timeout requirement or absence prerequisite for earlier tiers (TL / direct manager).

### 2. Team Scoping Interaction

- **Additive Scoping**: In SQL helper functions, `can_override` is evaluated with `OR`. Skip-level scoping is purely additive and does not restrict normal manager or lead scoping.
- **Sequential vs Override Route**: Direct managers/leads progress requests sequentially stage-by-stage via `decideLeaveRequest` (`canActOnStage`), whereas skip-level managers bypass the stage pipeline unilaterally via `overrideLeaveRequest`.
- **Dual-Role Partitioning**: In the UI (`src/routes/_authenticated/approvals.tsx` lines 118–133), if a user is both direct manager on the active stage and skip-level manager, the item is placed under "Waiting for your decision". If the request is at an earlier stage (e.g. TL), it appears under "Skip-level overrides".

### 3. Conflicts and Concurrency Gaps

- **No Concurrency Locking**: Neither `decideLeaveRequest` nor `overrideLeaveRequest` uses row-level locking (`FOR UPDATE`) or atomic status-conditioned updates (`WHERE status = 'pending'`). If a manager and skip-level manager decide simultaneously, both write events, resulting in a last-write-wins race condition.
- **Status Precedence Ambiguity**: In `resolveVisibleStatus` (`src/lib/approval.ts` lines 98–110), if an approval event and a skip-level override rejection event both exist, `events.some` sees the approval event and marks the request as "approved", masking the override rejection.
- **Orphaned Stages**: Overriding leaves `leave_requests.current_stage` frozen at its current stage without marking remaining stages as skipped.
- **Attendance Overwrites**: Direct edits to `attendance_entries` lack optimistic locking; concurrent edits by leads and skip-level managers silently overwrite each other.

### 4. Audit Logging Reality

- **No Dedicated Audit Tables**: Neither `leave_audit_log` nor `attendance_audit_log` exists.
- **Attendance Mutations**: Direct changes to `attendance_entries` have **zero audit logging** (only `created_by` and trigger-updated `updated_at`).
- **Leave Request Overrides** (`leave_request_events`):
  - `actor_employee_id`: **Preserved** with the actor's employee UUID.
  - `actor_role`: **NOT PRESERVED (stored as `NULL`)**, omitting the role and causing an empty role badge in the UI history, violating `CONTEXT.md` line 206.
  - `action`: Encoded as `"skip_level_override"` or `"skip_level_override_rejected"`.
  - `stage_order`: Set to `null`.
- **Double Counting**: Prevented by database unique constraints on `(employee_id, date)`.
