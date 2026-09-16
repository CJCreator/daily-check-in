# Verify server-side route and action blocking

Type: research
Status: resolved
Blocked by: none

## Question

Confirm deep-linking to a screen or triggering an action outside a role's navigation (e.g. Payroll, Policies, direct API/RPC calls) is actually blocked server-side (via DB RLS, edge functions, or RPC security definer checks), not just hidden from the UI navigation.

## Answer

### 1. Client-Side Routing Reality

- **No Role Guards in Router**: TanStack Router layout (`src/routes/_authenticated/route.tsx` lines 7–11) checks only `supabase.auth.getUser()`. Any authenticated user can deep-link to any URL. `canReachPath` in `src/lib/nav.ts` is unused dead code.
- **In-Component UI Checks**:
  - `/payroll-runs`, `/salary-rules`, `/chains`, `/codes`, `/employees/bulk-upload`, `/employees/bulk-salaries`, `/onboard` have in-component checks (e.g., `if (!isHr) return <AppShell>...`).
  - `/employees`, `/report`, `/approvals`, `/holidays` have **no route or in-component checks**; they render full views for all roles when deep-linked.

### 2. Server-Side Enforcement by Route & Feature

- **`/payroll-runs` & `/salary-rules`**: **Completely Enforced**. Database RLS policies (`payroll runs hr only`, `salary rules hr only`, `payslips readable by hr or owner when published`) block all non-HR data access. All server actions (`createPayrollRun`, `calculatePayrollRun`, `publishPayrollRun`) enforce `requireHr`. Database triggers enforce post-publish immutability.
- **`/employees` & `/report`**: **Completely Enforced (Data Scoped)**. When a regular employee deep-links, RLS (`can_view_employee`) restricts queries to return only their own row. `base_salary` column access is revoked at the database level. Direct mutations by employees are restricted by `can_edit_attendance` to today's date in Asia/Kolkata.
- **`/approvals`**: **Completely Enforced**. RLS restricts request visibility to `can_view_employee`. The `leave_requests` table grants no client `UPDATE` or `DELETE` rights; decisions must go through server functions (`decideLeaveRequest`, `overrideLeaveRequest`) which enforce stage role authorization.
- **`/chains` (Approval Chains)**: **Partially Enforced**. Mutations require `hr_admin` via RLS, but `SELECT` uses `USING (true)`, allowing all authenticated users to read company-wide chain configurations over direct PostgREST calls.
- **`/codes` (Attendance Codes)**: **Partially Enforced / UI Hiding for Managers** ⚠️. Policy `"codes managed by admins"` (`0000` line 154) uses `public.is_admin()`, which includes `manager`. The UI hides the page from managers (`if (!isHr)`), but if a manager makes direct Supabase calls, the database permits full INSERT/UPDATE/DELETE.
- **Self-Attendance Code Approval Nuance**: RLS `can_edit_attendance` enforces the same-day Asia/Kolkata restriction for employees, but does not check `requires_approval` on the code, allowing a user calling PostgREST directly to insert approval-required codes with `approval_state = 'approved'` for today.
