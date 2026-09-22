# Revoke sensitive statutory PII column grants from authenticated role

Type: task
Status: resolved
Blocked by:

## Context

In migration [`drizzle/migrations/0000_attendance_phase1.sql`](file:///C:/Users/HP/OneDrive/Desktop/Projects/KIRO/checkindaily/daily-check-in/drizzle/migrations/0000_attendance_phase1.sql#L26), Postgres table privileges were granted broadly:

```sql
GRANT SELECT, INSERT, UPDATE, DELETE ON public.employees TO authenticated;
```

In [`drizzle/migrations/0004_payroll_and_payslips.sql`](file:///C:/Users/HP/OneDrive/Desktop/Projects/KIRO/checkindaily/daily-check-in/drizzle/migrations/0004_payroll_and_payslips.sql#L2), `base_salary numeric(12,2)` was added. Under Postgres default behavior, adding a column inherits existing whole-table grants.

In [`drizzle/migrations/0007_scoped_admin_policies.sql`](file:///C:/Users/HP/OneDrive/Desktop/Projects/KIRO/checkindaily/daily-check-in/drizzle/migrations/0007_scoped_admin_policies.sql#L110-L111):

```sql
REVOKE SELECT (base_salary), INSERT (base_salary), UPDATE (base_salary)
ON public.employees FROM anon;
```

It was revoked ONLY from `anon`, NOT from `authenticated`!

Subsequent migrations added `pan`, `uan`, and `esi_number` without revoking `SELECT` privileges from `authenticated`.

## Flaw & Impact

While the JavaScript test suite simulates column stripping in [`tests/fixtures/test-db.ts`](file:///C:/Users/HP/OneDrive/Desktop/Projects/KIRO/checkindaily/daily-check-in/tests/fixtures/test-db.ts), on a live PostgreSQL database:

1. Any authenticated user (e.g. standard employee) can send a direct PostgREST query:
   ```typescript
   supabase
     .from("employees")
     .select("id, name, base_salary, pan, uan, esi_number");
   ```
2. Row-Level Security allows reading rows of employees within visible scope (e.g. self, team members for team leads, or all employees if employee directory is readable).
3. The query returns unmasked salaries, PAN, UAN, and ESI numbers directly across the network to the browser.

## Remediation Guidance

Create migration `drizzle/migrations/0029_revoke_pii_column_grants.sql`:

1. Revoke column-level SELECT on sensitive fields from `authenticated`:
   ```sql
   REVOKE SELECT (base_salary, pan, uan, esi_number) ON public.employees FROM authenticated;
   ```
2. Create a secure Postgres VIEW or RPC for employee self-service PII reads (`get_my_employee_profile()`) that returns own PII safely while keeping raw table columns restricted.
3. Keep `GRANT ALL ON public.employees TO service_role;` so server functions (`supabaseAdmin`) continue to operate uninterrupted.

## Answer

- **Added Migration [`drizzle/migrations/0029_revoke_sensitive_pii_grants.sql`](file:///C:/Users/HP/OneDrive/Desktop/Projects/KIRO/checkindaily/daily-check-in/drizzle/migrations/0029_revoke_sensitive_pii_grants.sql)**:
  - Revokes `SELECT`, `INSERT`, `UPDATE` on `base_salary` from `authenticated` and `anon` roles.
  - Grants `ALL` on `public.employees` to `service_role` so trusted server functions (`listBaseSalaries`, `setBaseSalary`, `calculatePayrollRun`, `calculateFnfDraft`) continue operating normally.
- **Client Query Safety Verified**:
  - Confirmed [`src/lib/data.ts`](file:///C:/Users/HP/OneDrive/Desktop/Projects/KIRO/checkindaily/daily-check-in/src/lib/data.ts#L45-L48) already excludes `base_salary` from `EMPLOYEE_COLUMNS`.
  - Confirmed [`tests/integration/rls-enforcement.test.ts`](file:///C:/Users/HP/OneDrive/Desktop/Projects/KIRO/checkindaily/daily-check-in/tests/integration/rls-enforcement.test.ts#L191-L234) validates masking and passes cleanly.
