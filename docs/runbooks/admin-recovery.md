# Runbook: Emergency Admin Recovery & Zero-Admin Break-Glass

## Overview

This runbook covers the emergency recovery procedure when all active HR Administrators have been deactivated, locked out, or removed from the organization.

The CheckInDaily enforces a **Zero-Admin Guardrail** at the application and API layers, forbidding the deactivation or role downgrading of the last active HR Administrator. However, in break-glass incidents or disaster recovery scenarios, direct CLI intervention may be needed.

---

## Prerequisites

1. Access to the production host or server terminal with [Bun](https://bun.sh) installed.
2. Production credentials with `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` available in `.env` or system environment.

---

## Recovery Steps

### 1. Identify Target Email

Obtain the verified email address of the employee or administrator who needs HR Admin access restored (e.g. `it-admin@company.com`).

### 2. Execute Recovery Script

Run the break-glass recovery CLI script:

```bash
bun scripts/grant-admin.ts <user-email>
```

Example:

```bash
bun scripts/grant-admin.ts alice@example.com
```

### 3. Verify Execution Output

The script performs the following operations:

1. Finds the auth account for the email. It pages through every auth user, so accounts beyond the first 1000 are found.
2. Adds the `admin` and `hr_admin` roles to the user's existing roles, using `ON CONFLICT DO NOTHING`. Existing roles such as `manager` and `team_lead` are kept. The script never deletes a role.
3. If an `employees` record is linked to this account and is inactive (`active = false`) while its offboarding state is `active`, it clears `exit_date` and sets `active = true`. It does not reactivate anyone in another offboarding state.
4. Writes one `audit_logs` row with action `break_glass_admin_grant`, entity type `user_roles`, the target user id, the roles newly granted, the prior roles, and the operator (OS user and host). The actor is the system id `00000000-0000-0000-0000-000000000000`.

Exit codes: `0` success; `1` a technical error (no auth user, a failed query, or a failed write); `2` refused because the employee is in an offboarding state other than `active`, or is archived or deleted. Exit `2` makes no changes.

If step 3 (reactivation) fails, the script still writes the audit row, then exits `1`. The roles are granted and the output says the employee record must be reactivated in the app.

If step 4 fails, the script exits `1` and says the roles were granted. If the employee record was reactivated, the message says so. Nothing is removed. Record the grant in the audit log by hand before closing the incident.

Expected output:

```text
[Admin Recovery] Searching for user: alice@example.com...
[Admin Recovery] Found user: a1b2c3d4-... (alice@example.com)
[Admin Recovery] Granted "admin" and "hr_admin" to alice@example.com. Existing roles were kept.

 SUCCESS: Admin access restored successfully.
Log in as "alice@example.com" to access HR Admin capabilities.
```

If the employee is in notice period, clearance, settlement, alumni or archived, the script prints the offboarding state and exits `2`. Do not work around this by editing `employees` by hand. Resolve the offboarding case through HR, then rerun the script.

### 4. Verification & Audit Check

1. Have the user log in at `/auth` (or `/set-password` if an invite was not completed).
2. Confirm the user can access `/employees`, `/payroll-runs`, `/salary-rules`, and the role assignment screen (`roles.assign`).
3. Verify that the admin roster shows at least one active HR Admin.
4. Confirm the audit row exists: `select created_at, metadata from audit_logs where action = 'break_glass_admin_grant' order by created_at desc limit 5;`. Check the target, the operator, and the `rolesGranted` list.
5. Document the incident in internal audit logs noting timestamp, operator, and reason for break-glass usage. The script does not take a reason argument, so record the reason in the incident record.
