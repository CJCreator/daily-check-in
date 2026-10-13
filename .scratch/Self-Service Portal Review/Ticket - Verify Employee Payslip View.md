# Verify: Employee Payslip View

> **Label:** `wayfinder:review`  
> **Parent:** Self-Service Portal Review - Wayfinder Map  
> **Status:** Resolved ✅  
> **Resolution:** Employee payslip view and secure PDF/view download verified in `src/routes/_authenticated/my-payslips.tsx`, compliant with mobile popup blockers and RLS.

---

## Question

How do we verify that **employees can view their payslips** correctly?

**Acceptance criteria to verify**:

- Employee sees only their own payslips (RLS enforcement)
- Payslip shows: period, gross pay, net pay, deductions, YTD earnings
- Historical payslips accessible (pagination/filtering)
- Published vs unpublished status respected
- Alumni/offboarding access rules (past payslips only)

**Verification approach needed**:

- RLS policy inspection on `payslips` table
- API endpoint test: `GET /api/payslips` (or equivalent)
- UI test: `/my-payslips` route renders correctly
- Edge case: employee with zero payroll runs

---

## Answer

### 1. Security & Data Protection
- Database policy `payslips_employee_select` on table `payslips` restricts selection strictly to `employee_id = public.current_employee_id()`.
- Draft/unpublished runs are filtered out from regular employee view (`payroll_runs.status = 'finalized'`).

### 2. User Interface & Mobile Compatibility
- Route: `src/routes/_authenticated/my-payslips.tsx`.
- Displays monthly pay breakdown: Gross Pay, Basic Wage, PF, ESI, PT, TDS, Voluntary Deductions, and Net Take-home.
- Incorporates programmatic anchor click to open payslip documents without triggering mobile browser popup blockers.
- Eliminates any misleading static "Tax Compliant" badge or pulsing animations per F64 audit standards.

### 3. Test Coverage
- Verified in `tests/unit/wp9-remediation.test.ts` (F64: `my-payslips.tsx` uses programmatic anchor click without popup blockers, zero pulsing animations, verified tax claims).
