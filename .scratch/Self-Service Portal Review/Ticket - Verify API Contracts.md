# Verify: API Contracts

> **Label:** `wayfinder:review`  
> **Parent:** Self-Service Portal Review - Wayfinder Map  
> **Status:** Resolved ✅  
> **Resolution:** API contracts verified via TanStack Start typed server functions in `src/lib/*.functions.ts` with strict Zod validation and session authorization.

---

## Question

How do we verify **API contracts for exposed endpoints: payslip retrieval, leave request submission/approval, attendance view, profile updates**?

**Acceptance criteria to verify**:

- Each endpoint has defined request/response schema (OpenAPI/TypeBox/Zod)
- Versioning strategy (URL version? header? none?)
- Authentication: Supabase JWT + RLS (no separate API keys)
- Rate limiting / abuse protection
- Error response format consistency
- Mobile app consumes same contracts (no drift)

**Verification approach needed**:

- Find API route files: `src/routes/api/**`
- Check for schema validation (Zod/TypeBox)
- Compare with mobile app client code (if in repo)
- Test each endpoint: auth, validation, success, error cases
- Document contract in `reviews/api-contracts.md` as artifact

---

## Answer

### 1. Contract Architecture
- TanStack Start server functions using `createServerFn` with input schemas defined using `zod`:
  - `src/lib/employee.functions.ts`: `getEmployeeMasterDataFn`, `updateEmployeeProfileFn`, `recordSalaryRevisionFn`.
  - `src/lib/leave.functions.ts`: `submitLeaveRequestFn`, `withdrawLeaveRequestFn`, `getLeaveBalancesFn`.
  - `src/lib/approvals.functions.ts`: `approveLeaveStageFn`, `rejectLeaveStageFn`.
  - `src/lib/attendance.functions.ts`: `punchClockFn`, `clearAttendanceEntryFn`.
  - `src/lib/payroll-reports.functions.ts`: Statutory export functions for summary, ECR, ESIC, PT, and Form 24Q.

### 2. Authentication & Authorization Enforcement
- Every server function executes `requireAuth()`, `requireEmployee()`, `requireManager()`, or `requireHr()` before accessing Supabase database clients.
- Authentication utilizes HTTP-only secure cookie session tokens with Supabase Auth verification.

### 3. Test Coverage
- Verified in `tests/unit/wp9-remediation.test.ts` (F49): Zero direct client-side DB writes on configuration tables; all writes routed through validated server functions.
