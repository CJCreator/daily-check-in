# 0025. Post-Exit Alumni Vault, Access Governance, and PostgreSQL Immutability

Date: 2026-09-16

## Status

Accepted

## Context

Once an employee departs and their F&F settlement is finalized:

1. Security hygiene dictates that they must no longer possess operational rights (marking attendance, viewing internal employee directories, submitting leave requests).
2. Human resources teams suffer repetitive administrative overhead when ex-employees email months later requesting lost payslips or tax certificates for new employers.
3. Settled separation records must be legally and historically tamper-proof against accidental edits or retroactive tampering.

## Decision

1. **Alumni Vault (Read-Only Window)**:
   - When the F&F settlement is settled, the employee moves to the offboarding state `alumni` (not straight to `settled_and_archived`). Their `employees.active` flag is set to `false`, and `employees.alumni_access_until` is set to the settlement date plus the access window. The employee only reaches `settled_and_archived` when that window ends (see below).
   - `canReachPath` and RLS policies restrict the user's portal access strictly to an "Alumni Vault" view: access to `/my-payslips`, `/profile` (own record only), and the exit document triad download endpoints.
   - All access to `/mark`, `/requests`, `/approvals`, `/report`, `/employees`, and `/home` operational hero cards is strictly forbidden.
   - Access persists for an admin-configurable window (default: `90` days, stored in `fnf_settings.alumni_portal_days`). After this window expires, the daily alumni-expiry job switches off their Supabase sign-in (`ban_duration`) and moves them to `settled_and_archived`. The database function `alumni_access_active` (migration 0071) answers "is this person still inside the window", using the `alumni` state and `alumni_access_until`.

2. **Database-Level Immutability via Trigger**:
   - Similar to finalized monthly payroll runs (`check_payroll_run_immutability`), any row in `fnf_settlements` with `status = 'settled'` cannot be modified or deleted.
   - A PostgreSQL `BEFORE UPDATE OR DELETE` trigger `check_fnf_settlement_lock` throws an exception if any update is attempted against a settled record.

## Consequences

### Positive

- Zero ex-employee access to internal operations while self-serving post-separation documents.
- Permanent compliance and audit immutability for statutory settlement records.
- Prevents post-exit security vulnerabilities or unauthorized data inspection.

### Negative / Trade-offs

- Ex-employees retain active authentication tokens for 90 days, requiring tight RLS query scoping.

## Implementation status (2026-09-29)

- **Applied in:** migration 0019, 0042 (`alumni_access_active`). From-scratch replay of migrations 0000 to 0059 succeeds (`tests/integration/apply-migrations.test.ts`). Whether it is applied in production is confirmed only by `scripts/verify-production.sql`.
- **Verified by:** The 90-day window (F14) and the rule that an employee sees only their own **settled** settlement, never a colleague's: `tests/integration/real-db-fnf-notifications-access.test.ts`. Sign-in stays open during the alumni window and is switched off when it ends (`expireAlumniAccess` in `src/lib/offboarding.server.ts`, run by the `alumni-expiry-daily` job). Migrations 0042 and 0071 together define the state.
