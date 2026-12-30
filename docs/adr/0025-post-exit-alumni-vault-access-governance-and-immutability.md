# 0025: Post-exit Alumni Vault, access governance, and immutability

Date: 2026-09-16

We added a time-limited read-only Alumni Vault for settled former employees and enforced database-level immutability on settled rows in `fnf_settlements`.

## Status

Accepted

## Context

After an employee exits and their F&F settlement is finalized:

1. They must lose operational access (marking attendance, browsing the directory, submitting leave requests).
2. Former employees still need past payslips and exit documents for new employers, creating repeat HR requests.
3. Settled separation records must be protected from accidental edits or deletion.

## Decision

1. **Alumni Vault (read-only window).**
   - When the F&F settlement is settled, `employees.offboarding_status` moves to `alumni` (not directly to `settled_and_archived`). `employees.active` becomes `false`, and `employees.alumni_access_until` is set to the settlement date plus `fnf_settings.alumni_portal_days` (default `90` days).
   - `ALUMNI_PATHS` in `src/lib/nav.ts` and `canReachPath` restrict alumni strictly to 4 routes: `/home` (labeled **Former employee vault**), `/my-payslips`, `/my-documents`, and `/profile` (own record only).
   - Alumni cannot open `/mark`, `/requests`, `/approvals`, `/report`, or `/employees`, or view operational hero cards on `/home`.
   - When the window expires, `expireAlumniAccess` in `src/lib/offboarding.server.ts` (run by the daily `alumni-expiry-daily` job) bans the Supabase sign-in (`ban_duration`) and moves the employee to `settled_and_archived`.
   - The database function `alumni_access_active` checks whether an employee is still inside the `alumni` window based on `offboarding_status` and `alumni_access_until`.

2. **Database-level immutability.**
   - Similar to finalized monthly payroll runs, any row in `fnf_settlements` with `status = 'settled'` cannot be modified or deleted.
   - The `BEFORE UPDATE OR DELETE` trigger `check_fnf_settlement_lock` rejects changes to settled rows. Migration `0102_fnf_delete_holiday_guard_payslips_bucket.sql` fixed the trigger to return `OLD` on `DELETE` and `NEW` on `UPDATE`.

## Consequences

### Positive

- Former employees download their own payslips and exit documents without operational access.
- Settled F&F rows stay immutable in the database.

### Trade-offs

- Former employees keep active sign-in credentials for 90 days, which requires strict RLS and route scoping.

## Implementation status

- **Applied in:**
  - Migration `0019`: `fnf_settlements` and `check_fnf_settlement_lock`.
  - Migration `0042`: initial `alumni_access_active`.
  - Migration `0081_alumni_state.sql` (also consolidated in `0071_one_session_atomic_accrual_alumni_state.sql`): moved settled employees into the `alumni` stage with `alumni_access_until` and deferred sign-in ban to expiry.
  - Migration `0084_fnf_second_person.sql`: second-person confirmation before settlement.
  - Migration `0102_fnf_delete_holiday_guard_payslips_bucket.sql`: fixed `check_fnf_settlement_lock` return value on `DELETE`.
  - Migration `0140_fnf_no_self_settle.sql`: blocks anyone from preparing or confirming their own exit settlement.
- **Verified by:** `tests/integration/real-db-fnf-notifications-access.test.ts` checks the 90-day window and confirms employees see only their own settled settlement.
