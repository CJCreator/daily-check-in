# Runbook: First Admin, Emergency Admin Recovery & Zero-Admin Break-Glass

## Overview

This runbook covers two procedures that both end with `scripts/grant-admin.ts`:

1. **Creating the first admin of a fresh environment** (empty `user_roles`).
2. **Emergency recovery** when all active HR Administrators have been deactivated, locked out, or removed from the organization.

The CheckInDaily enforces a **Zero-Admin Guardrail** at the application and API layers, forbidding the deactivation or role downgrading of the last active HR Administrator. However, in break-glass incidents or disaster recovery scenarios, direct CLI intervention may be needed.

There is **no self-service sign-up** and **no first-user bootstrap** (migration `0115_remove_signup_bootstrap.sql`, ISS-17). `/auth` offers only sign-in and password reset. The `handle_new_user()` trigger on `auth.users` never grants a role: it links a new auth account to the employee record with the same email (case-insensitive) and refuses any account without one ("Sign-ups are closed"). `signup_open()` always returns `false`. So the first person to reach `/auth` on a fresh environment can no longer make themselves HR admin; the first admin is created deliberately, with the steps below.

---

## Prerequisites

1. Access to the production host or server terminal with [Bun](https://bun.sh) installed.
2. Production credentials with `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` available in `.env` or system environment.
3. For a fresh environment only: access to the Supabase project as its owner (Dashboard SQL editor and Authentication, or `psql` as the database owner).

---

## Creating the First Admin of a Fresh Environment

Use this when the environment has no roles at all (for example right after the migrations are applied to a new project). Nobody can sign in to onboard anyone yet, so the first admin is provisioned by the operator.

### 1. Create the person's employee record

As the database owner (Supabase Dashboard > SQL editor, or `psql`), insert a pending employee record with the person's work email:

```sql
INSERT INTO public.employees (name, email, status)
VALUES ('<Full name>', '<work-email>', 'pending');
```

The record must exist **before** the auth account: without it the `auth.users` trigger refuses the account with "Sign-ups are closed".

### 2. Create the auth account for that email

In Supabase Dashboard > Authentication > Users, use **Invite user** (preferred: the person sets their own password through the invitation link at `/set-password`) or **Add user** with the same email. The trigger links the new account to the employee record by email. It grants no role.

### 3. Grant the admin role

```bash
bun scripts/grant-admin.ts <work-email>
```

The script finds the auth account, assigns `hr_admin` and confirms the linked employee record is active (see "Verify Execution Output" below). `hr_admin` holds `roles.assign`, so this person can grant every further role (including `admin`) from the Roles and access screen; every other employee is then onboarded through the app, which creates their record, sends the invitation and assigns their role.

For the local Docker stack, run it under the guarded local environment so it can only reach `127.0.0.1`:

```bash
bun --no-env-file scripts/e2e/with-local-env.ts bun --no-env-file scripts/grant-admin.ts <work-email>
```

### 4. First sign-in

The person signs in at `/auth` (or completes the invitation at `/set-password`). On the first sign-in the app calls `mark_first_login()`, which flips the record from `pending` to `active`. Then continue with "Verification & Audit Check" below.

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
