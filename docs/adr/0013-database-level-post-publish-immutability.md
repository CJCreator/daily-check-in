# 0013: Database-Level Post-Publish Immutability

To guarantee that published payroll runs and employee payslips cannot be tampered with or accidentally deleted, we decided to enforce strict immutability at the PostgreSQL engine level using `BEFORE UPDATE` and `BEFORE DELETE` triggers combined with RLS restrictions, enforcing that corrections are handled solely via adjustments in subsequent payroll periods.

## Status

Accepted

## Context

Prior to this decision, immutability was enforced only by TypeScript conditionals (`if (run.status !== 'draft')`) in server functions. At the PostgreSQL level, any user with the `hr_admin` role possessed unrestricted `ALL` (Insert, Update, Delete) privileges on `payslips` and `payroll_runs` regardless of status. Furthermore, `payslips` defined `ON DELETE CASCADE` from `payroll_runs`, meaning an unconstrained delete on a published run would wipe out historical employee payslips without database-level resistance.

## Considered Options

1. **TypeScript-level validation only (Status Quo)**: Rely on server actions to reject edits. Rejected because direct database updates, migrations, compromised API credentials, or backend bugs could mutate or delete legal tax documents.
2. **PostgreSQL RLS check only**: Add `NOT public.run_is_published(...)` to the `payslips` RLS policy. Rejected as insufficient on its own because RLS does not prevent cascading deletes or protect against backend service-role operations.
3. **Database Engine Triggers + RLS Policy + Next-Month Adjustment Policy**: Attach PostgreSQL triggers that raise exceptions on any attempt to update or delete rows linked to published runs, paired with RLS policies, mandating that post-publish errors are corrected as adjustment line items in future payroll runs.

## Consequences

- PostgreSQL trigger functions on `payroll_runs` and `payslips` abort any `UPDATE` or `DELETE` when `status = 'published'` (excepting the initial `pdf_url` attachment during publishing).
- Cascading deletes from `payroll_runs` to `payslips` are blocked once published.
- Auditing standards are preserved: historical financial records remain immutable, and corrections are processed via explicit adjustment line items in subsequent runs.
