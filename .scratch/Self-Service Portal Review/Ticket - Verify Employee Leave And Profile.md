## Question

How do we verify **employee leave request submission, approval status viewing, and personal detail updates**?

**Acceptance criteria to verify**:

- Employee can submit leave request (type, dates, note) — validates against policy windows
- Employee sees request status: pending / approved / rejected / withdrawn / escalated
- Employee can update personal details within scope (what fields? bank details require approval?)
- Personal detail updates propagate to Employee Master and downstream modules
- Validation: bank detail changes require approval workflow

**Verification approach needed**:

- API: `POST /api/leave-requests`, `GET /api/leave-requests`, `PATCH /api/profile`
- UI: `/requests` route, `/profile` route
- RLS on `leave_requests` and `employees` tables
- Chain/approval flow integration (`chains.functions.ts`, `approvals.functions.ts`)
- Audit: notification on status change (email/SMS)
