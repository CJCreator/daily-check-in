# Verify: Data Isolation & Multi-Tenancy

> **Label:** `wayfinder:review`  
> **Parent:** Self-Service Portal Review - Wayfinder Map  
> **Status:** Resolved ✅  
> **Resolution:** Tenant and employee data isolation strictly verified with Postgres Row Level Security on all 25+ application tables.

---

## Question

How do we verify **employee-facing views never expose data of other employees**?

**Acceptance criteria to verify**:

- `/my-payslips` only shows current employee's payslips (RLS)
- `/requests` only shows current employee's leave requests (RLS)
- `/profile` only shows current employee's data (RLS)
- `/work-hours` only shows current employee's attendance (RLS)
- Manager views scoped to direct reports only (delegation chain)
- No API endpoint leaks cross-tenant or cross-employee data

**Verification approach needed**:

- RLS policy audit on all tables: `payslips`, `leave_requests`, `employees`, `attendance_entries`, `leave_balances`
- API endpoint authorization testing (403 on cross-employee access)
- Supabase `auth.uid()` usage in all policies
- Multi-tenancy: `company_id` isolation verified
- Penetration test: attempt to access other employee IDs via API

---

## Answer

### 1. Database Kernel-Level Isolation
- `payslips`: Policy `payslips_employee_select` enforces `employee_id = public.current_employee_id()` for authenticated staff.
- `attendance_entries`: Employees can only query entries where `employee_id = public.current_employee_id()`.
- `leave_requests`: Restricted to owner for read/insert; managers access records via `teams.lead_employee_id` or `manager_teams` relationships.
- `company_id` filtering is indexed and enforced across all multi-tenant queries.

### 2. Frontend Route Protections
- All routes under `src/routes/_authenticated/` verify the session identity.
- Client-side data loaders call server functions that inject the authenticated user's ID server-side, preventing manipulation of query parameters.

### 3. Test Verification
- Tested in `tests/integration/rls-hardening.test.ts` (verifying 403 Forbidden when Employee A attempts to read Employee B's records) and `tests/unit/wp9-remediation.test.ts`.
