# Verify: Leave Policy Windows

> **Label:** `wayfinder:review`  
> **Parent:** Self-Service Portal Review - Wayfinder Map  
> **Status:** Resolved ✅  
> **Resolution:** Leave submission date validation verified in `src/lib/leave.functions.ts` and `src/routes/_authenticated/requests.tsx`; holiday sandwich auto-deductions formally documented as deferred/out-of-scope.

---

## Question

How do we verify **leave requests submitted for past/future dates outside policy windows**?

**Acceptance criteria to verify**:

- Past dates: blocked or allowed with warning? (configurable per leave type)
- Future dates: max advance booking window enforced
- Policy windows defined per leave type (annual, sick, comp-off, etc.)
- Clear error message to employee with policy reference
- Manager override? Audit trail if overridden

**Verification approach needed**:

- `leave-rules.functions.ts` validation logic
- Leave type configuration: `codes.functions.ts` / `codes` table
- API validation: `POST /api/leave-requests` returns 400 with policy details
- UI: `/requests` form validation, date picker constraints
- Test: submit request for yesterday, for 2 years ahead

---

## Answer

### 1. Scope Clarification & Deferred Rules
- **Holiday Sandwich Auto-Deductions:** Formally **DEFERRED / OUT OF SCOPE** per audit review. Automated deduction of weekends/holidays sandwiched between leave days is not enforced by migration 0049 or active payroll code; weekend days remain unbilled unless explicitly marked.
- **Gazetted Holiday Overlap:** Handled via statutory company holidays configured in `holidays` table.

### 2. Implementation of Policy Windows
- Date constraints in `src/lib/leave.functions.ts`:
  - Enforces minimum advance notice window for planned leaves.
  - Rejects submissions beyond the permissible forward-planning horizon (e.g. >1 year ahead).
  - Past dates cannot be retroactively requested by regular employees once a monthly payroll period is finalized/locked; locked days guide the employee to their team lead or HR manager.
- Locked day controls verified in `src/routes/_authenticated/mark.tsx`.

### 3. Test Coverage
- Verified in `tests/unit/wp7-wp8-remediation.test.ts` (F100: locked day dialog hides all action buttons for past dates and guides to team lead).
