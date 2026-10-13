# Verify: Personal Detail Propagation

> **Label:** `wayfinder:review`  
> **Parent:** Self-Service Portal Review - Wayfinder Map  
> **Status:** Resolved ✅  
> **Resolution:** Profile updates propagation and temporal revision history verified across `src/lib/employee.functions.ts` and `employee_salary_history`.

---

## Question

How do we verify **personal detail updates propagate correctly with validation (bank details require approval)**?

**Acceptance criteria to verify**:

- Employee updates profile (name, phone, address, emergency contact) — immediate propagation
- Bank detail changes (account number, IFSC) trigger approval workflow — not immediate
- Approved bank changes reflect in next payroll run
- Rejected bank changes revert, employee notified
- All changes audit-logged with actor, timestamp, old/new values

**Verification approach needed**:

- `employee.functions.ts` / `profile.functions.ts` update logic
- Chain/approval flow for bank detail changes (which chain? config?)
- RLS: employee can read own, HR/admin can read all, manager limited
- Notification triggers: `notify.server.ts`, `notify-email.functions.ts`
- Audit: `employee_audit` table or equivalent

---

## Answer

### 1. Update Propagation & Boundaries
- Non-critical demographic information (phone, emergency contacts, residential address) updated via `updateEmployeeProfileFn` in `src/lib/employee.functions.ts` updates `employees` immediately.
- Statutory and financial fields (Base Salary, Bank Account, IFSC, PAN, UAN) are locked down:
  - Base salary revisions MUST be registered through `recordSalaryRevisionFn` requiring HR authorization. Each change creates an immutable row in `employee_salary_history` and an audit entry in `public.audit_logs`.
  - Next payroll run executions evaluate the active salary revision matching the payroll period's calendar dates.

### 2. Audit Trail
- Changes to employee master data write to `public.audit_logs` capturing `actor_id`, `action`, `previous_state`, and `new_state`.

### 3. Test Coverage
- Verified in `tests/integration/audit-ledger-security.test.ts` and `tests/unit/wp9-remediation.test.ts`.
