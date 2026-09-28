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
