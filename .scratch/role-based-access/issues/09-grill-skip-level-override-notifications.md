# Grill skip-level override notifications to direct leads

Type: grilling
Status: resolved
Blocked by: 05

## Question

Do skip-level override actions need a notification or confirmation to the employee's regular manager or team lead so they are not surprised by a decision made outside the normal hierarchical route?

## Answer

### Decision: Full Notification & Audit Trail (Option A)

1. **Proactive In-App Notifications**:
   - Whenever a skip-level manager executes `overrideLeaveRequest` (approve or reject), an in-app notification must be automatically dispatched to:
     1. The employee's assigned **Team Lead** (`teams.lead_employee_id`).
     2. The employee's designated **Reporting Manager** (`employees.reporting_manager_id`).
   - Notification text explicitly states: `"[Manager Name] approved/rejected a leave request for [Employee Name] via skip-level override."`
2. **Audit Trail Role Recording Fix**:
   - Fix the bug in `src/lib/approvals.functions.ts` (`overrideLeaveRequest`) where `actor_role` was omitted and stored as `NULL`.
   - Explicitly record `actor_role: 'manager'` (or the caller's actual role) in `leave_request_events` so that the request history timeline renders the actor badge cleanly in full compliance with `CONTEXT.md` line 206.
3. **No Timeout Gate Required**:
   - Skip-level managers retain authority to step in immediately without waiting for stage timeout sweeps, relying on notification transparency to keep direct approvers aligned.
