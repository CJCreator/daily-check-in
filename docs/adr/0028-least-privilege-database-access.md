# 0028: Least-Privilege Database Access

Browser-facing database roles get exactly the privileges the application uses, no more, and the
guarantee is checked against a real Postgres rather than assumed from reading policies.

## Status

Accepted (2026-09-29)

## Context

Row-level security decides which rows a signed-in user can touch, and the first audit relied on it. A
follow-up pass replayed every migration onto an empty Postgres and tried to get around each rule as a
manager, a team lead, an employee and an anonymous visitor. Four things sat outside what RLS protects,
or were wrongly believed to be closed:

- **Function execute (N7).** Postgres grants `EXECUTE` on every new function to `PUBLIC`, and `anon`
  inherits it. Migration 0030 ran `REVOKE ... FROM anon` on eight helpers, which removes only anon's
  explicit entry, so 28 `SECURITY DEFINER` functions stayed callable through `/rest/v1/rpc` without
  signing in. One of them, `trigger_scheduled_route()`, builds `app_base_url || path` and sends the
  job's bearer token with the request; a path such as `@attacker.example/x` turns the host into the
  attacker's. It would have been armed the moment operations set `app_base_url`.
- **"Admin" that meant manager (N6).** `is_admin()` is `hr_admin OR manager`. Migration 0016 stopped
  using it on the tables it audited; 0050 and 0051 used it again, exposing every employee's tax
  declaration, year-to-date tax, payout batches, bank transactions and the general ledger to any
  team manager, and letting managers change tax declarations and payout batches.
- **Write privileges the app never uses (N5).** `authenticated` could `INSERT`, `DELETE` and `UPDATE`
  a dozen `employees` columns. Every real write goes through a server function using the service role,
  after a role check, validation, an audit entry and the offboarding and payroll rules. The row
  policies let a team's manager through, so a manager could change a report's `join_date`,
  notice period, reporting lines, or delete the record, directly and unaudited.
- **Privileges RLS does not govern (N3).** `TRUNCATE` is not subject to row-level security, and
  Supabase's default privileges grant it to the browser roles on every new table.

## Decision

1. **Browser roles hold only what the application uses.** `employees`: `UPDATE (shift_start_time,
shift_end_time)` only, no `INSERT` or `DELETE`. `audit_logs`: `SELECT` only. No `TRUNCATE`,
   `TRIGGER` or `REFERENCES` on any public table (migrations 0053, 0055).
2. **`is_admin()` means HR admin and nothing wider.** Nothing in the application calls it; there is no
   finance role. Where managers legitimately need to see their own people's data (work patterns,
   corrections) the policy says so with `can_view_employee()`, which is scoped to their teams (0054).
3. **Functions are private by default.** `EXECUTE` is revoked from `PUBLIC` and `anon` on every function
   the application defines in `public`, granted to `authenticated` (policies call these helpers) and
   `service_role`. The only anonymous function is `signup_open()`. Scheduler functions are service-role
   only, and `trigger_scheduled_route()` accepts only `/api/public/cron/<name>` paths (0056). Functions that
   belong to an extension (`btree_gist` puts about 200 in `public`) are left alone, by 0056, by check B04 and
   by the exposure test: on a hosted database a superuser owns them, so the migration role cannot revoke
   from them, and they are not the application's surface. Found when the production catch-up script was
   rehearsed as a non-superuser (`scripts/prod-catch-up-0039-0059.sql`).
4. **The guarantee is tested against real Postgres, at two levels.** Targeted tests as each role
   (`real-db-write-matrix`, `real-db-read-matrix`, `real-db-finance-access`,
   `real-db-fnf-notifications-access`, `real-db-column-security`, `real-db-function-exposure`) and
   schema-wide invariants read from the catalog (`real-db-catalog-invariants`): RLS on every table, no
   policy for `anon` or `PUBLIC`, no anonymous function beyond the allow-list, no truncate privilege, an
   HR-only `is_admin()`. Each was shown to fail when the protection is removed.

## Consequences

- A new table or function is checked without anyone writing a test for it. The cost is that a
  function used by a row policy needs an explicit `GRANT EXECUTE ... TO authenticated`, and a table that
  the browser writes to needs an explicit grant; forgetting either fails a test at once.
- `REVOKE ... FROM anon` is a no-op when `PUBLIC` holds the privilege. Revoke from `PUBLIC`, then grant
  to the roles that need it. This is the lesson of finding F10, whose "fix" did nothing for 28 functions.
- A manager can still edit a teammate's shift times through the data API (two columns, no pay effect),
  because the work-hours screen writes them from the browser. This is recorded as an allowed case in
  `real-db-write-matrix.test.ts`.
- Operations must apply migrations 0053-0056 before setting `app_config.app_base_url`.

## Considered options

1. **Rely on RLS alone.** Rejected: it does not cover `TRUNCATE`, definer functions, or a table nobody
   remembered to enable it on.
2. **Rewrite each policy that used `is_admin()` instead of redefining the function.** Rejected as the
   main fix: redefining it also protects any policy added later. Two policies that needed manager
   visibility were rewritten as well.
3. **Move the shift-time write to a server function and drop browser writes entirely.** A reasonable
   future step; not needed to close the exposure, and it would touch the HR dashboard.
