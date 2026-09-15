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
- A new script `scripts/grant-admin.ts` provides a secure, deterministic command for promoting an employee to `hr_admin`.
- `docs/runbooks/admin-recovery.md` documents both the script usage and manual SQL fallback steps.
