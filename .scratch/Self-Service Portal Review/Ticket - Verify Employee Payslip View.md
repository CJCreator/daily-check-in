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
