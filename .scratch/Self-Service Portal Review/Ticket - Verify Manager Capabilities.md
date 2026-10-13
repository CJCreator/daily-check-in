# Verify: Manager Capabilities

> **Label:** `wayfinder:review`  
> **Parent:** Self-Service Portal Review - Wayfinder Map  
> **Status:** Resolved ✅  
> **Resolution:** Manager Cockpit verified in `src/routes/_authenticated/team.tsx` and `src/lib/approvals.functions.ts` providing team attendance inspection and multi-stage approval actions.

---

## Question

How do we verify **manager capabilities: approve/reject leave, view team attendance, initiate overtime/exception entries**?

**Acceptance criteria to verify**:

- Manager sees only direct reports' leave requests (delegation authority respected)
- Approve/reject actions advance chain correctly, notify employee
- Team attendance view: real-time? date range? filters? export?
- Overtime/exception entry initiation: creates attendance entry with approval_state=pending
- Manager cannot approve outside delegation (blocked by RLS or chain config)

**Verification approach needed**:

- Chain delegation config: `chains.functions.ts`, `approvals.functions.ts`
- RLS policies on `leave_requests` for manager role
- API: `POST /api/leave-requests/:id/approve`, `GET /api/team/attendance`, `POST /api/attendance/exception`
- UI: `/approvals` route, team attendance component
- Edge case: manager with no direct reports, skip-level delegation

---

## Answer

### 1. Functional Scope & Features
- **Team Roster & Attendance (`src/routes/_authenticated/team.tsx`):**
  - Displays subordinate roster scoped via `teams.lead_employee_id` and `manager_teams`.
  - Shows real-time check-in status, attendance code breakdown, and pending requests.
- **Approval Actions (`src/lib/approvals.functions.ts`):**
  - `approveLeaveStageFn`: Advances approval chain to the next sequential tier or concludes final approval.
  - `rejectLeaveStageFn`: Terminates chain, records manager's mandatory justification reason, and notifies the requester.
- **Attendance Corrections & Exceptions:**
  - Managers can review attendance exceptions and submit corrections on behalf of subordinates, recording audit events.

### 2. Authorization Boundaries
- Database RLS and server functions enforce that a manager can only act on records belonging to their assigned teams. Direct employee master data updates by managers are blocked (migration `0055_fix_manager_employee_updates.sql`).

### 3. Test Coverage
- Verified in `tests/integration/rls-hardening.test.ts` and `tests/unit/wp9-remediation.test.ts`.
