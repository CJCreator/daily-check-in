# Runbook: Emergency Admin Recovery & Zero-Admin Break-Glass

## Overview

This runbook covers the emergency recovery procedure when all active HR Administrators have been deactivated, locked out, or removed from the organization.

The Attendance & Payroll Tracker enforces a **Zero-Admin Guardrail** at the application and API layers, forbidding the deactivation or role downgrading of the last active HR Administrator. However, in break-glass incidents or disaster recovery scenarios, direct CLI intervention may be needed.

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

1. Validates that an auth account exists for the specified email.
2. Updates `user_roles` to assign `hr_admin` to the user's UUID.
3. If an `employees` record is linked to this account and is currently marked inactive (`active = false`), it automatically clears `exit_date` and sets `active = true`.

Expected output:

```text
[Admin Recovery] Searching for user: alice@example.com...
[Admin Recovery] Found user: a1b2c3d4-... (alice@example.com)
[Admin Recovery] Granted "hr_admin" role to alice@example.com.
[Admin Recovery] Employee record is active (Alice Smith).

 SUCCESS: Admin access restored successfully.
Log in as "alice@example.com" to access HR Admin capabilities.
```

### 4. Verification & Audit Check

1. Have the user log in at `/auth` (or `/set-password` if an invite was not completed).
2. Confirm the user can access `/employees`, `/payroll-runs`, and `/salary-rules`.
3. Verify that the admin roster shows at least one active HR Admin.
4. Document the incident in internal audit logs noting timestamp, actor, and reason for break-glass usage.
