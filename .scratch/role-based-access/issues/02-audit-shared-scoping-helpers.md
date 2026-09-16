# Audit shared scoping helpers vs inline policy logic

Type: research
Status: resolved
Blocked by: none

## Question

Confirm which shared helper each policy actually calls (`has_role`, `can_view_employee`, `can_approve`, `can_override`, etc.) versus any policy that rolled its own inline scoping logic instead. Identify any drift, inconsistency, or redundant logic across SQL functions.

## Answer

### 1. Helper Functions Catalog

- **`has_role(_user_id, _role)`** (`0000` line 89): SECURITY DEFINER STABLE. Validates against `public.user_roles`. Stable across all migrations.
- **`current_employee_id()`** (`0000` line 94): SECURITY DEFINER STABLE. Resolves `employees.id` for `auth.uid()`.
- **`is_admin()`** (`0000` line 99): Checks `hr_admin OR manager`. **Zombie helper**: Intended to be replaced in `0007`, but never dropped and still active on `attendance_codes` and `user_roles`.
- **`can_view_employee(_target_id)`** (`0000` line 104, redefined in `0011` line 16): Combines `hr_admin`, self, Team Lead (`t.lead_employee_id`), Team Manager (`mt.manager_employee_id`), and Skip-Level Manager (`can_override`).
- **`can_view_request(_request_id)`** (`0003` line 87): Reuses `can_view_employee(leave_requests.employee_id)`.
- **`run_is_published(_run_id)`** (`0004` line 78): Checks `payroll_runs.status = 'published'`.
- **`can_manage_team(_team_id)`** (`0007` line 2): Checks `hr_admin` OR `manager_teams.manager_employee_id = current_employee_id()`.
- **`can_manage_employee(_employee_id)`** (`0007` line 19): Checks `hr_admin` OR `can_manage_team(e.team_id)`. (Note: excludes TL and skip-level).
- **`can_override(_employee_id)`** (`0011` line 1): Checks if authenticated employee is designated `skip_level_manager_id`.
- **`is_team_lead_of(_team_id)`** (`0013` line 4): Checks if employee is `teams.lead_employee_id`.
- **`can_edit_attendance(_employee_id, _entry_date)`** (`0013` line 24): Multi-tier check (`hr_admin`, manager, team lead, skip-level, or self for today in Asia/Kolkata) with freeze check against published/finalized payroll runs.
- **`can_approve`**: **Does not exist in DB migrations.** Leave approvals are executed exclusively in TypeScript server code (`src/lib/approvals.functions.ts` via `canActOnStage` using `service_role`).

### 2. Policies with Inline Scoping Logic

- **`storage.objects` (payslips bucket)** (`0010` lines 9–23): Inlines queries for `status = 'published'` and `e.user_id = auth.uid()` instead of using canonical helpers `run_is_published` and `current_employee_id()`.
- **`notification_emails_sent`** (`0006` line 80): Inlines user lookup `EXISTS (SELECT 1 FROM employees WHERE id = employee_id AND user_id = auth.uid())` rather than `employee_id = current_employee_id()`.
- **`leave_balances`** (`0012` lines 104–109): Only allows `hr_admin` OR `employee_id = current_employee_id()`. Managers and Team Leads cannot read subordinate leave balances via direct Supabase queries.
- **`user_roles`** (`0000` line 136): Inlines `user_id = auth.uid() OR is_admin()`.

### 3. Drift, Inconsistencies & Redundancies

1. **`is_admin()` Security Drift**: While `0007` scoped down manager authority for `teams`, `employees`, and `approval_chains`, `is_admin()` remained attached to `attendance_codes` (`0000`: 154) and `user_roles` (`0000`: 136), allowing Managers full write access to global attendance codes and read access to all role assignments.
2. **`can_manage_employee` Omission**: `0011` added `can_override` to viewing and attendance editing, but omitted it from `can_manage_employee`, meaning skip-level managers cannot edit employee team profiles.
3. **Trigger Function Hygiene**: Trigger functions `prevent_published_payroll_run_mutation` and `prevent_published_payslip_mutation` (`0012` lines 117–161) lack `SECURITY DEFINER` and `SET search_path = public`.
4. **Duplicated Joins in `can_view_employee`**: Redefined in `0011` using raw joins instead of leveraging `can_manage_team` and `is_team_lead_of`.
