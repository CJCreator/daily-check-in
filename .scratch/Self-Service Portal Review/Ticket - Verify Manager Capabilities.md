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
