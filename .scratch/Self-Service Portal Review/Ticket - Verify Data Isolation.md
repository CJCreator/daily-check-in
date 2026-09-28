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
