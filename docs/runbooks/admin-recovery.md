# First admin, emergency admin recovery, and break-glass access

This runbook covers three operational procedures:

1. Create the first admin in a fresh environment where `user_roles` is empty.
2. Restore admin access when all active HR admins are locked out, deactivated, or removed.
3. Reset Two-Step Sign-In when an HR admin or admin loses their authenticator app.

CheckInDaily enforces a zero-admin guardrail in the application and API layers. You cannot deactivate or downgrade the last active HR admin through the app. Use `scripts/grant-admin.ts` only during initial environment setup or break-glass incidents.

There is no self-service sign-up and no first-user bootstrap (migration `0115_remove_signup_bootstrap.sql`). `/auth` provides only sign-in and password reset. `signup_open()` always returns `false`.

The `handle_new_user()` trigger on `auth.users` (`drizzle/migrations/0115_remove_signup_bootstrap.sql:36-59`) never grants a role. It allows a new auth user only when one of these conditions holds:

- A `pending`, unlinked (`user_id IS NULL`) row exists in `public.employees` with the same email (case-insensitive). The trigger links that row to `NEW.id` and never re-points a row linked to another auth user.
- A row in `public.employees` already carries `user_id = NEW.id` (for a seeded or administratively provisioned account).

Any other sign-up fails with `Sign-ups are closed. Ask your administrator to create your account.`

## Prerequisites

- Terminal access with [Bun](https://bun.sh) installed.
- `SUPABASE_URL` (or `VITE_SUPABASE_URL`) and `SUPABASE_SERVICE_ROLE_KEY` exported in your shell or `.env`.
- For fresh environment setup and authenticator resets: owner access to the Supabase project (Dashboard SQL Editor and Authentication, or `psql` as the database owner).

## Create the first admin of a fresh environment

Use this procedure when `public.user_roles` is empty, such as immediately after applying migrations to a new project.

### 1. Create the employee record

Run this SQL as the database owner in Supabase Dashboard > **SQL Editor**, or with `psql`:

```sql
INSERT INTO public.employees (name, email, status)
VALUES ('<Full name>', '<work-email>', 'pending');
```

Create the employee record before the auth account. Without a `pending`, unlinked row matching the email, `handle_new_user()` rejects the new auth user.

### 2. Create the auth account

Open Supabase Dashboard > **Authentication** > **Users**. Select **Invite user** (preferred, because the person sets a password at `/set-password`) or **Add user** with the same email.

The trigger claims the `pending`, unlinked employee record by email. It grants no role.

### 3. Grant admin roles

Run the grant script:

```bash
bun scripts/grant-admin.ts <work-email>
```

The script always grants both `admin` and `hr_admin` (`BREAK_GLASS_ROLES`), using `ON CONFLICT DO NOTHING`. It also verifies whether the linked employee record is active. Because `hr_admin` holds `roles.assign`, this user can assign further roles from the Roles and access screen at `/access`. Onboard all other employees through the app.

For the local Docker stack, run the script inside the guarded local environment so it only reaches `127.0.0.1`:

```bash
bun --no-env-file scripts/e2e/with-local-env.ts bun --no-env-file scripts/grant-admin.ts <work-email>
```

### 4. Complete first sign-in

Have the person sign in at `/auth` or complete their invite at `/set-password`. The app calls `mark_first_login()` from `src/routes/set-password.tsx:222` and `src/lib/employees.queries.ts:106` to change the employee status from `pending` to `active`.

Because the account holds `admin` and `hr_admin`, the app redirects to `/mfa` before opening any other page. The user scans the QR code with an authenticator app and enters the 6-digit code. Continue to [Verify and audit the grant](#verify-and-audit-the-grant).

## Restore admin access during an incident

### 1. Confirm the target email

Verify the work email address of the employee or administrator who needs admin access restored.

### 2. Run the recovery script

Execute `scripts/grant-admin.ts`:

```bash
bun scripts/grant-admin.ts <user-email>
```

Example:

```bash
bun scripts/grant-admin.ts alice@example.com
```

### 3. Check what the script did

The script performs these actions in order:

1. Pages through all auth users (`AUTH_PAGE_SIZE = 1000`) to find the account by case-insensitive email.
2. Upserts `admin` and `hr_admin` into `public.user_roles` with `ON CONFLICT DO NOTHING`. Existing roles such as `manager` or `team_lead` stay intact. The script never deletes roles.
3. If an `employees` row is linked to the user and has `active = false` while `offboarding_status = 'active'`, clears `exit_date` and sets `active = true`. It refuses to reactivate anyone in another offboarding state.
4. Inserts one `audit_logs` row with `action = 'break_glass_admin_grant'`, `entity_type = 'user_roles'`, the target user ID, `previousRoles`, `rolesGranted`, and the operator (`user@host`). The actor ID is `00000000-0000-0000-0000-000000000000`.

Exit codes:

- `0`: Success.
- `1`: Technical error (missing auth user, failed query, failed reactivation, or failed audit write).
- `2`: Refused because the employee is archived, deleted, or in an offboarding state other than `active`. No changes were written.

If step 3 (reactivation) fails, the script still writes the audit row and exits `1`. The roles remain granted. Reactivate the employee record in the app.

If step 4 (audit write) fails, the script exits `1` and reports that the roles were granted (and whether reactivation succeeded). Nothing is rolled back. Insert the audit record manually before closing the incident.

Expected output when granting new roles:

```text
[Admin Recovery] Searching for user: alice@example.com...
[Admin Recovery] Found user: a1b2c3d4-... (alice@example.com)
[Admin Recovery] Granted "admin" and "hr_admin" to alice@example.com. Existing roles were kept.

 SUCCESS: Admin access restored successfully.
Log in as "alice@example.com" to access HR Admin capabilities.
```

Expected output when the user already holds both roles:

```text
[Admin Recovery] "alice@example.com" already holds "admin" and "hr_admin". Nothing new granted.
```

Warning printed when no `employees` row is linked to the auth account:

```text
[Admin Recovery] Warning: No employee record is linked to this account. Roles were granted to the auth account only.
```

If the employee is in notice period, clearance, settlement, alumni, or archived state, the script prints the offboarding state and exits `2`. Do not edit `employees` manually to bypass this check. Resolve the offboarding case through HR, then rerun the script.

### Verify and audit the grant

1. Have the user sign in at `/auth` (or finish the invite at `/set-password`).
2. Confirm access to `/employees`, `/payroll-runs`, `/salary-rules`, and `/access` (Roles and access).
3. Verify the roster lists at least one active HR admin.
4. Confirm the audit row exists:

   ```sql
   SELECT created_at, metadata
   FROM audit_logs
   WHERE action = 'break_glass_admin_grant'
   ORDER BY created_at DESC
   LIMIT 5;
   ```

   Check the target email, operator, and `rolesGranted` list.

5. Record the timestamp, operator, and reason in your internal incident log. The script does not accept a reason argument.

## Two-Step Sign-In: Lost Authenticator App

HR and Admin accounts require Two-Step Sign-In (a password plus a 6-digit code from an authenticator app). If an HR admin or admin loses their phone or deletes the app, remove their authenticator factor in Supabase so they can enroll a new one. Never switch the check off in the code to let someone in.

Removing the factor keeps all roles intact. A password alone still cannot open the app; the next sign-in redirects the user to `/mfa` to set up a new authenticator.

### Before you reset

1. Verify the requester's identity by calling the phone number in their employee record or asking in person. Do not act on an email or chat message alone.
2. Record the requester's work email, the date and time in IST, and who made the request.

### Reset the authenticator in Supabase

1. Sign in to the Supabase dashboard as the project owner and open the CheckInDaily project.
2. Open **SQL Editor** and create a new query.
3. Run this query with the person's work email:

   ```sql
   delete from auth.mfa_factors
   where user_id = (
     select id from auth.users where lower(email) = lower('<work-email>')
   );
   ```

4. Confirm one or more rows were deleted. Zero rows means the email is wrong or the user has no enrolled factor; verify the email and stop.
5. Optionally revoke all active sessions so an existing browser cannot remain signed in:

   ```sql
   delete from auth.sessions
   where user_id = (
     select id from auth.users where lower(email) = lower('<work-email>')
   );
   ```

6. Tell the user to sign in at `/auth` with their password. They are redirected to `/mfa` to scan a new QR code and enter the 6-digit code.
7. Log the reset in the incident record: requester, verifier and method, operator, and time in IST.

You can also view authenticators under **Authentication** > **Users** in the Supabase dashboard, but screen labels change. Use the SQL query above as the reliable method.

### Reset the only admin

The SQL steps run in the Supabase dashboard, not inside CheckInDaily. They work even when nobody can sign in to the app. Keep at least two people with Supabase project owner access and at least two active HR admins in the app (see `docs/adr/0005-admin-recovery-and-zero-admin-guardrails.md`).

If the person also forgot their password, have them use **Forgot password** on `/auth` before step 6.

### Verify TOTP is enabled in Supabase

In the Supabase dashboard, open **Authentication** > **Multi-Factor** (or **Sign In / Providers** > **Multi-Factor**). Confirm **TOTP (App Authenticator)** is enabled. It is enabled by default on hosted projects. If it is disabled, re-enable it in Supabase rather than changing application code.
