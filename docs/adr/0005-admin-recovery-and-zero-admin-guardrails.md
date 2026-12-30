# 0005: Admin recovery and zero-admin guardrails

We enforce database triggers and server guardrails that block removal of the last active `admin` or `hr_admin`, require at least two active administrators by policy, and provide `scripts/grant-admin.ts` backed by `SUPABASE_SERVICE_ROLE_KEY` for break-glass recovery.

## Status

Accepted

## Context

Administrative actions require active `admin` or `hr_admin` access. Previously, nothing stopped the sole administrator from revoking their own role or deactivating their account. Losing the last admin required ad-hoc manual SQL to restore access.

## Considered options

1. **Exposed emergency web endpoint**: Expose a recovery route protected by a master token. Rejected due to credential exposure risk.
2. **Ad-hoc Supabase SQL**: Rely on engineers editing rows in Supabase Studio. Rejected because it lacks standardization and auditing.
3. **Database and server guardrails plus CLI break-glass script**: Block last-admin removal in PostgreSQL and application code, require two active admins by policy, and recover access through a documented CLI script.

## Consequences

- Migration `0101` unified last-admin database triggers and `revoke_role_guarded` to protect both `admin` and `hr_admin`. Deactivating an employee or revoking a role fails unless at least one other active holder of that role remains.
- Migration `0115` removed the 2026-09-29 first-signup bootstrap in `handle_new_user()`. Self-signup is closed even when `user_roles` is empty. Create the first admin with `scripts/grant-admin.ts` as documented in `docs/runbooks/admin-recovery.md`.
- `scripts/grant-admin.ts` grants `admin` and `hr_admin` additively (`ON CONFLICT DO NOTHING`) and never deletes existing roles such as `manager` or `team_lead`.
- Each script run writes one `audit_logs` row with action `break_glass_admin_grant`, entity `user_roles`, and system actor ID `00000000-0000-0000-0000-000000000000`. If the audit insert fails, the script exits non-zero without rolling back the grant.
- The script rejects any employee who is archived, deleted, or not in `offboarding_status = 'active'` (such as `notice_period`, `clearance_pending`, `settlement_drafted`, `alumni`, or `settled_and_archived`). It reactivates an inactive employee only when the lifecycle state is `active`.
- The script pages through all auth users, so accounts past the first 1,000 remain recoverable.
- Normal admin grants use `roles.assign` in the app. Use `scripts/grant-admin.ts` only when no active admin can grant access.
- `docs/runbooks/admin-recovery.md` documents script usage and manual SQL fallback steps.

## The only HR person's own requests (30 December 2026)

Nobody decides their own request. When no other active HR person exists, an Admin decides the HR person's own leave, leave cancellations, attendance corrections and unconfirmed days (missed check-outs), with an audit entry each time. A suspended or former HR person does not count as active. A step that a manager or team lead can act on stays theirs; an Admin takes a request step only when it is the HR step, there is no step, or nobody can act on it. An unconfirmed day has no steps, so the Admin may confirm it even when a manager could. Overtime and comp-off requests are not covered.

The test lives in one database function, `admin_stands_in_for_sole_hr` (migrations `0167` and `0171`).
