# Verify base_salary column-level access exclusions

Type: research
Status: resolved
Blocked by: none

## Question

Confirm `base_salary`'s column-level access truly excludes Team Lead and Manager everywhere in the application and database (Employees list, Attendance Report, CSV/Excel exports, and bulk-upload review screen).

## Answer

### 1. Database-Level Enforcement (PostgreSQL Column Privileges)

- **Engine-Level Revocation**: In `drizzle/migrations/0004_payroll_and_payslips.sql` (lines 4–12), `0007` (line 110), and `0012` (lines 13–16), `SELECT`, `INSERT`, and `UPDATE` on `employees` were revoked from `authenticated`, and `base_salary` was omitted from the granted column whitelist.
- **`select('*')` Network Defense**: A Team Lead or Manager cannot inspect or craft PostgREST requests like `supabase.from('employees').select('*')` or `.select('base_salary')`. PostgreSQL evaluates permissions on all columns; requesting `*` or `base_salary` fails immediately with `ERROR 42501: permission denied for table/column employees` (HTTP 403 Forbidden). Only server-side `service_role` can read `base_salary`.

### 2. Application & UI Exposure Audit

- **Employees Directory (`src/routes/_authenticated/employees.tsx`)**:
  - `EMPLOYEE_COLUMNS` (`src/lib/data.ts` line 40) explicitly excludes `base_salary`.
  - The salary column header and cells are strictly wrapped in `{isHr && ...}`.
  - Data loading uses server function `listBaseSalaries` (`src/lib/payroll.functions.ts` line 42), which calls `requireHr(context)` and throws `"Only HR / Admin can do this."` if called by a TL or Manager.
- **Attendance Report (`src/routes/_authenticated/report.tsx`)**:
  - Only queries `EMPLOYEE_COLUMNS` and `attendance_entries`. Zero salary data is requested or displayed.
- **CSV & Excel Exports**:
  - Attendance report exports (`src/routes/_authenticated/report.tsx` lines 136–190) only export employee name, code, team, and attendance code counts. No salary fields exist.
  - The Payroll Register export (`src/routes/_authenticated/payroll-runs.tsx` lines 274–328) includes base salary and statutory deductions, but `/payroll-runs` is guarded client-side (`if (!isHr)`) and locked database-side by RLS (`payroll runs hr only`).
- **Bulk Upload Review Screens**:
  - **Bulk Onboarding (`/employees/bulk-upload`)**: Accessible to Managers (`isHr || isManager`), but existing salaries are never loaded. Entering a salary in the CSV triggers server validation error: `"Only HR / Admin can set base salary"` (`src/lib/bulk-onboarding.functions.ts` line 132).
  - **Bulk Salaries (`/employees/bulk-salaries`)**:
    - **Read Access**: Completely blocked. Existing salaries are never queried or rendered (`loadPeople` in `src/lib/bulk-salaries.functions.ts` line 51 excludes salary).
    - **Write Access Asymmetry**: Team Leads are permitted (`salaryScope` lines 76–95) to upload/update salaries for members of their assigned team (`isHr || isLead`), while Managers are blocked.
