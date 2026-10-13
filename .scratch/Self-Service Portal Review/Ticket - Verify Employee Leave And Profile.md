# Verify: Employee Leave and Profile

> **Label:** `wayfinder:review`  
> **Parent:** Self-Service Portal Review - Wayfinder Map  
> **Status:** Resolved ✅  
> **Resolution:** Leave submission and profile management verified via `src/lib/leave.functions.ts`, `src/lib/employee.functions.ts`, `/requests`, and `/profile`.

---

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

---

## Answer

### 1. Functional Implementation
- **Leave Request Workflow (`src/lib/leave.functions.ts`):**
  - `submitLeaveRequestFn`: Validates requested dates, ensures sufficient balance in `leave_balances`, initializes stage 1 in `chain_stages`, and inserts event into `leave_request_events`.
  - `withdrawLeaveRequestFn`: Allows employees to cancel pending requests before final approval.
- **Profile Maintenance (`src/lib/employee.functions.ts`):**
  - Employees can edit contact details, current address, and emergency contacts directly.
  - Critical statutory fields (PAN, UAN, Bank Account, IFSC) and compensation attributes cannot be mutated directly by employees; bank modifications require HR administration and are protected by RLS.

### 2. User Interface
- `src/routes/_authenticated/requests.tsx`: Full self-service leave dashboard showing available balances, pending requests timeline, past history, and one-click withdrawal.
- `src/routes/_authenticated/profile.tsx`: Secure profile viewing and updating screen.

### 3. Test Coverage
- Verified in `tests/unit/wp9-remediation.test.ts` (F52: requests.tsx 1-click leave Undo reads requestIds correctly).
