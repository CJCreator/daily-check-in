# 0013: Database-level post-publish immutability

We enforce payroll immutability in PostgreSQL using `BEFORE UPDATE` and `BEFORE DELETE` triggers plus RLS policies. Published runs stay locked, and corrections belong in subsequent payroll runs.

## Status

Accepted

## Context

Previously, immutability relied on TypeScript checks (`if (run.status !== 'draft')`) inside server functions. At the database level, `hr_admin` had full `ALL` privileges on `payroll_runs` and `payslips` regardless of status. Because `payslips` referenced `payroll_runs` with `ON DELETE CASCADE`, deleting a published run wiped out historical payslips with no database guardrail.

## Considered options

1. **TypeScript checks only**: Reject mutations in server actions. Rejected because direct SQL, migrations, service-role keys, or backend bugs can bypass server actions.
2. **RLS policies only**: Add `NOT public.run_is_published(...)` checks to `payslips` policies. Rejected because RLS does not block cascading deletes or service-role writes.
3. **Database triggers, RLS policies, and forward adjustments**: Block unauthorized updates and deletes in PostgreSQL triggers and RLS, and record post-publish corrections as adjustments in later payroll runs.

## Consequences

- PostgreSQL triggers on `payroll_runs` and `payslips` reject any `UPDATE` or `DELETE` when `status = 'published'`, except attaching the initial `pdf_url` during publishing. That update may change only `pdf_url` and `updated_at` (migration `0159`).
- `guard_payroll_run_transition` (migrations `0082`, `0123`, and `0145`) also protects `finalized` runs. A `finalized` run can return to `draft` only through `reopen_payroll_run()` (migration `0145`). A `published` run stays permanently locked.
- Cascading deletes from `payroll_runs` to `payslips` are blocked once finalized or published.
- Historical financial records remain immutable, and post-publish corrections go through adjustment line items in subsequent runs.
