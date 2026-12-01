# 0005: Admin Recovery and Zero-Admin Guardrails

To prevent permanent administrative lockout and protect against organizational single points of failure, we decided to enforce a server-level guardrail preventing the deletion or role revocation of the last active HR/Admin, mandate a minimum of two active administrators in policy, and provide a secure CLI script (`scripts/grant-admin.ts`) backed by `SUPABASE_SERVICE_ROLE_KEY` for break-glass recovery.

## Status

Accepted

## Context

Administrative capabilities (payroll runs, salary configurations, employee management, and role modifications) require an active session with the `hr_admin` role. In the previous implementation, the UI did not prevent an administrator from revoking their own admin role or deactivating their own account. If the sole admin was locked out, lost credentials, or left the company, administrative access could only be restored by executing manual database queries.

## Considered Options

1. **Exposed Emergency Web Endpoint**: A public-facing recovery endpoint accepting a master password/token. Rejected due to unnecessary attack surface and credential exposure risks.
2. **Ad-hoc Supabase SQL**: Rely entirely on engineers logging into Supabase Studio console to run manual SQL. Rejected because it lacks standardized execution, auditing, and speed during critical payroll cycles.
3. **Server Guardrails + CLI Break-Glass Script + Documented Runbook**: Prevent self-lockout programmatically, require two admins in practice, and supply a CLI script run in a secure server environment with the existing service role key.

## Consequences

- Mutations modifying `user_roles` or deactivating employees must check that at least one other active `hr_admin` exists before proceeding.
- A new script `scripts/grant-admin.ts` provides a secure, deterministic command for restoring administrative access. It grants `admin` and `hr_admin` additively (`ON CONFLICT DO NOTHING`), so existing roles such as `manager` and `team_lead` are kept. It never deletes a role.
- Every run writes one `audit_logs` row with action `break_glass_admin_grant`, entity `user_roles`, and the system actor id `00000000-0000-0000-0000-000000000000`, because a CLI run has no signed-in user. If the audit row cannot be written, the script exits non-zero and says so. It does not roll back the grant.
- The script refuses, without writing, any employee whose offboarding lifecycle is not `active` (`notice_period`, `clearance_pending`, `settlement_drafted`, `alumni`, `settled_and_archived`) or who is archived or deleted. It reactivates an inactive employee only when the lifecycle is `active`.
- The script pages through every auth user, so accounts beyond the first 1000 can be recovered.
- `docs/runbooks/admin-recovery.md` documents both the script usage and manual SQL fallback steps.

## Addendum (2026-09-29): first-sign-up bootstrap

> **Update: this bootstrap was removed in migration 0115.** A brand-new database no longer makes the
> first person to sign up an administrator. Nobody can sign up on their own any more; the first admin
> is created with `scripts/grant-admin.ts` (see `docs/runbooks/admin-recovery.md`). Point 2 and the
> "Consequence" in point 3 below describe the old behaviour and no longer apply. They are kept as history.

The guardrails above stop the application from removing the last HR admin. They do not cover the
database trigger that creates accounts, `handle_new_user()` on `auth.users`, which has three
behaviours (pinned by `tests/integration/real-db-signup-closed.test.ts`, run against real Postgres):

1. **Roles exist** (normal operation): a sign-up is accepted only for someone HR has already
   onboarded. The employee record is linked to the new account and no role is granted. Anyone
   else is refused with "Sign-ups are closed."
2. **`user_roles` is completely empty**: the first sign-up becomes `hr_admin`. This is the
   intended bootstrap for a brand-new database.
3. **Consequence**: if `user_roles` were ever emptied out-of-band (manual SQL, a bad restore),
   the next person to sign up would become the administrator. The application cannot cause this,
   because the zero-admin guardrail keeps at least one admin, so it needs direct database access.
   After any restore or manual edit of `user_roles`, check the table is not empty before
   re-opening sign-in (see `docs/runbooks/backup-and-restore.md`).

## Addendum (2026-11-08): additive break-glass grant

The original script removed every existing role from the target and granted only `hr_admin`. It did not
grant `admin`, which holds `roles.assign` and `payroll.publish`, so a recovered account could not restore
role assignment. It wrote no audit row and reactivated employees in any lifecycle state. The consequences
above describe the corrected behaviour. The earlier wording "promoting an employee to `hr_admin`" is
superseded: the script adds `admin` and `hr_admin` and keeps every other role.

The grant is still the documented break-glass path and is not a self-service route. An account that
should hold admin for normal operation is granted it through `roles.assign` in the app. The script is
for the case where no active admin can do that.
