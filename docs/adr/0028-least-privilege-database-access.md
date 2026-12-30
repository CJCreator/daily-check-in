# 0028: Least-privilege database access

Browser-facing database roles get only the privileges the application uses, verified against real Postgres rather than assumed from policy text.

## Status

Accepted (2026-09-29; extended by `0075`, `0098`, `0103`, `0113`, `0141`, `0143`, and `0156`)

## Context

Row-level security (RLS) controls which rows a signed-in user reads or writes, but an audit against real Postgres found four gaps outside RLS:

- **Default function execute grants.** Postgres grants `EXECUTE` on new functions to `PUBLIC`, so `anon` inherits it. Running `REVOKE ... FROM anon` alone leaves `PUBLIC` intact, which kept 28 `SECURITY DEFINER` functions callable through `/rest/v1/rpc` without signing in. `trigger_scheduled_route()` built `app_base_url || path` and attached the cron bearer token, creating a server-side request risk if `app_base_url` was set.
- **Overbroad `is_admin()` helper.** `is_admin()` originally matched both `hr_admin` and `manager`. Migrations `0050` and `0051` reused it, exposing tax declarations, YTD tax data, and the dropped payout and ledger tables to managers.
- **Unused write privileges.** `authenticated` could `INSERT`, `DELETE`, and `UPDATE` many `employees` columns directly, bypassing server validation, audit logging, offboarding checks, and payroll locks.
- **Table privileges outside RLS.** Supabase default privileges granted `TRUNCATE`, `TRIGGER`, and `REFERENCES` to browser roles, and RLS does not govern `TRUNCATE`.

## Decision

1. **Grant browser roles only what the application uses.**
   - Remove `INSERT` and `DELETE` on `employees` and `INSERT`, `UPDATE`, and `DELETE` on `audit_logs` for browser roles.
   - Remove `TRUNCATE`, `TRIGGER`, and `REFERENCES` on all public tables (migrations `0053` and `0055`).
   - Initially `authenticated` kept `UPDATE (shift_start_time, shift_end_time)` on `employees`. Migration `0098_revoke_role_guarded_and_shift_write.sql` revoked that grant too; shift updates now go through the server function `setEmployeeShift` (`src/lib/shift.functions.ts`).
2. **Replace `is_admin()` with `can()`.**
   - Migration `0054` restricted `is_admin()` to `hr_admin` and switched manager visibility policies to `can_view_employee()`.
   - Migrations `0067` through `0074` moved policies onto `can()`, and migration `0075_drop_unused_access_helpers.sql` dropped `is_admin()` and `accessible_employee_ids()`.
3. **Make functions private by default.**
   - Revoke `EXECUTE` from `PUBLIC` and `anon` on application functions in `public`, then grant only to `authenticated` or `service_role` as needed.
   - The only anonymous function is `signup_open()`.
   - Scheduler functions are `service_role` only, and `trigger_scheduled_route()` accepts only `/api/public/cron/<name>` paths (migration `0056`).
   - Extension-owned functions (such as `btree_gist` functions in `public`) are excluded because non-superuser migration roles cannot revoke privileges from them.
4. **Enforce grants, column reads, MFA, and invoker reads in later migrations.**
   - `0103_grant_matrix_as_code.sql`: encodes role and table grant expectations in SQL.
   - `0113_browser_column_grants.sql`: grants browser `SELECT` explicitly on non-sensitive columns added after column-scoped grants on `company_profile` and `employees`.
   - `0141_require_aal2_sensitive_rpcs.sql`: enforces `aal2` (two-step sign-in) inside sensitive `SECURITY DEFINER` RPCs granted to `authenticated`.
   - `0143_security_permission_reads_and_trigger_execute.sql`: drops an older permissive `role_permissions` read policy and tightens trigger function execute grants.
   - `0156_home_bootstrap.sql` (may not be applied in production yet): implements `home_bootstrap()` as `SECURITY INVOKER`, so caller RLS and column grants apply automatically.
5. **Verify against real Postgres.**
   - Role tests (`real-db-write-matrix`, `real-db-read-matrix`, `real-db-finance-access`, `real-db-fnf-notifications-access`, `real-db-column-security`, `real-db-function-exposure`) and catalog checks (`real-db-catalog-invariants`) fail if RLS is missing, `anon` or `PUBLIC` gains access, or `TRUNCATE` is granted.

## Consequences

- New tables and functions require explicit `GRANT EXECUTE` or table grants when used by browser sessions; missing grants fail real-DB tests right away.
- Always revoke from `PUBLIC` before granting to specific roles; revoking from `anon` alone has no effect while `PUBLIC` retains the privilege.
- Shift-time edits are audited and permission-checked through `setEmployeeShift` instead of direct browser writes.
- Operations must keep migrations `0053` through `0056` applied before setting `app_config.app_base_url`.

## Considered options

1. **Rely on RLS alone.** Rejected. RLS does not protect `TRUNCATE`, `SECURITY DEFINER` functions, or tables where RLS was omitted.
2. **Keep browser writes on employee shift columns.** Replaced in `0098_revoke_role_guarded_and_shift_write.sql` by `setEmployeeShift`.
