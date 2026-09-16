# Enumerate RLS access by role

Type: research
Status: resolved
Blocked by: none

## Question

For each role (Employee, Team Lead, Manager, Skip-Level Manager, HR/Admin), enumerate every table and action (SELECT, INSERT, UPDATE, DELETE) it can currently reach via RLS policies in the database, independent of what the UI shows or hides.

## Answer

### 1. Key Database Security Findings

- **100% RLS Coverage**: All 22 public tables and `storage.objects` (payslips bucket) have RLS explicitly enabled.
- **Column-Level Revocation on `base_salary`**: In `0004` (line 4) and `0007` (line 110), `SELECT`, `INSERT`, and `UPDATE` on `employees.base_salary` are explicitly REVOKED from `authenticated` and `anon`. Direct PostgREST queries for `base_salary` fail with permission denied for all roles (including HR Admin); access requires server-side `service_role`.
- **Leave Request Write Protection**: `leave_requests` only permits `SELECT` and `INSERT` (for self) for `authenticated`. There are **no client UPDATE or DELETE policies**, and `leave_request_events` has **no client INSERT policy**. All approvals, rejections, withdrawals, and overrides MUST go through server functions (`src/lib/approvals.functions.ts`) using `service_role`.
- **`attendance_codes` Security Leak**: In `0000` (line 154), policy `"codes managed by admins"` calls `public.is_admin()` (`hr_admin` OR `manager`). While `0007` scoped down manager authority for `teams`, `employees`, and `approval_chains`, it did not drop or update this policy. Consequently, `manager` retains database INSERT/UPDATE/DELETE access over global `attendance_codes` despite `CONTEXT.md` specifying codes are HR-only.

---

### 2. Role x Table x Action Matrix (Direct Client PostgREST Access)

| Table                                   | Action                   | Employee          | Team Lead           | Manager                | Skip-Level Mgr              | HR / Admin             |
| --------------------------------------- | ------------------------ | ----------------- | ------------------- | ---------------------- | --------------------------- | ---------------------- |
| **`teams`**                             | SELECT                   | Global            | Global              | Global                 | Global                      | Global                 |
|                                         | INSERT / DELETE          | —                 | —                   | —                      | —                           | Global                 |
|                                         | UPDATE                   | —                 | —                   | Managed Teams          | —                           | Global                 |
| **`employees`** _(Excl. `base_salary`)_ | SELECT                   | Self              | Self + Team         | Self + Managed         | Self + Subordinates         | Global                 |
|                                         | INSERT / UPDATE / DELETE | —                 | —                   | Managed Teams          | —                           | Global                 |
| **`user_roles`**                        | SELECT                   | Self              | Self                | Global (`is_admin`)    | Self                        | Global                 |
|                                         | INSERT / UPDATE / DELETE | —                 | —                   | —                      | —                           | Global                 |
| **`manager_teams`**                     | SELECT                   | Global            | Global              | Global                 | Global                      | Global                 |
|                                         | INSERT / UPDATE / DELETE | —                 | —                   | —                      | —                           | Global                 |
| **`attendance_codes`**                  | SELECT                   | Global            | Global              | Global                 | Global                      | Global                 |
|                                         | INSERT / UPDATE / DELETE | —                 | —                   | Global (`is_admin`)    | —                           | Global                 |
| **`attendance_entries`**                | SELECT                   | Self              | Self + Team         | Self + Managed         | Self + Subordinates         | Global                 |
|                                         | INSERT / UPDATE / DELETE | Self (Today only) | Self (Today) + Team | Self (Today) + Managed | Self (Today) + Subordinates | Global                 |
| **`approval_chains`**                   | SELECT                   | Global            | Global              | Global                 | Global                      | Global                 |
|                                         | INSERT / UPDATE / DELETE | —                 | —                   | —                      | —                           | Global                 |
| **`approval_chain_stages`**             | SELECT                   | Global            | Global              | Global                 | Global                      | Global                 |
|                                         | INSERT / UPDATE / DELETE | —                 | —                   | —                      | —                           | Global                 |
| **`leave_requests`**                    | SELECT                   | Self              | Self + Team         | Self + Managed         | Self + Subordinates         | Global                 |
|                                         | INSERT                   | Self              | Self                | Self                   | Self                        | Self                   |
|                                         | UPDATE / DELETE          | — _(Server only)_ | — _(Server only)_   | — _(Server only)_      | — _(Server only)_           | — _(Server only)_      |
| **`leave_request_events`**              | SELECT                   | Self              | Self + Team         | Self + Managed         | Self + Subordinates         | Global                 |
|                                         | INSERT / UPDATE / DELETE | — _(Server only)_ | — _(Server only)_   | — _(Server only)_      | — _(Server only)_           | — _(Server only)_      |
| **`salary_rules`**                      | ALL                      | —                 | —                   | —                      | —                           | Global                 |
| **`payroll_runs`**                      | SELECT / INSERT          | —                 | —                   | —                      | —                           | Global                 |
|                                         | UPDATE / DELETE          | —                 | —                   | —                      | —                           | Global _(Pre-publish)_ |
| **`payroll_run_overrides`**             | ALL                      | —                 | —                   | —                      | —                           | Global                 |
| **`payslips`**                          | SELECT                   | Self (Published)  | Self (Published)    | Self (Published)       | Self (Published)            | Global                 |
|                                         | INSERT / UPDATE / DELETE | —                 | —                   | —                      | —                           | Global _(Pre-publish)_ |
| **`notifications`**                     | SELECT / UPDATE          | Self              | Self                | Self                   | Self                        | Self                   |
|                                         | INSERT / DELETE          | —                 | —                   | —                      | —                           | —                      |
| **`bulk_upload_batches`**               | SELECT                   | Uploader only     | Uploader only       | Uploader only          | Uploader only               | Global                 |
| **`bulk_upload_rows`**                  | SELECT                   | Uploader only     | Uploader only       | Uploader only          | Uploader only               | Global                 |
| **`notification_emails_sent`**          | SELECT                   | Self (Recipient)  | Self (Recipient)    | Self (Recipient)       | Self (Recipient)            | Global                 |
| **`cron_secrets`**                      | ALL                      | —                 | —                   | —                      | —                           | — _(service_role)_     |
| **`company_holidays`**                  | SELECT                   | Global            | Global              | Global                 | Global                      | Global                 |
|                                         | INSERT / UPDATE / DELETE | —                 | —                   | —                      | —                           | Global                 |
| **`cron_job_runs`**                     | SELECT                   | —                 | —                   | —                      | —                           | Global                 |
| **`leave_balances`**                    | SELECT                   | Self              | Self                | Self                   | Self                        | Global                 |
|                                         | INSERT / UPDATE / DELETE | —                 | —                   | —                      | —                           | Global                 |
| **`storage.objects` (`payslips`)**      | SELECT                   | Self (Published)  | Self (Published)    | Self (Published)       | Self (Published)            | Global                 |
|                                         | INSERT / UPDATE / DELETE | —                 | —                   | —                      | —                           | Global                 |

---

### 3. Server-Side / RPC Only Workflows

- **Leave Approvals & Decisions**: Server functions (`decideLeaveRequest`, `batchApproveLeaveRequests`, `overrideLeaveRequest`) execute with `service_role` because RLS lacks client UPDATE policies on `leave_requests` and INSERT policies on `leave_request_events`.
- **Compensation & Salary Management**: Handled via server functions (`src/lib/bulk-salaries.functions.ts`) using `service_role` because of column privilege revocation.
- **Bulk Onboarding**: Creation of auth users and batch rows is executed via server functions (`src/lib/bulk-onboarding.functions.ts`).
- **Payroll Processing**: Generation and publishing is executed server-side via `supabaseAdmin`.
