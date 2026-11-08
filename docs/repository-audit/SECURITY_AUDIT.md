# Security Audit

Audit date: 2026-11-08. No exploitation was attempted and no external system was accessed. Evidence comes from source review and from replaying the 99 migrations onto a local Postgres with Supabase-equivalent roles and default privileges, then querying the catalogue and running the repository's own 605 integration tests (601 pass). Secret values are never reproduced here; where a credential is present in the repository its location is named and its value redacted.

Risk scale: **Critical** (exploitable now, high impact), **High** (exploitable under realistic conditions or high-impact integrity gap), **Medium** (defence-in-depth gap or limited impact), **Low** (hygiene). The IDs match `MASTER_FINDINGS.csv`.

## 1. Security posture summary

| Area | State | Evidence |
|---|---|---|
| Authentication | Supabase email/password; JWT validated server-side with `auth.getClaims`; CSRF middleware re-enabled explicitly for server functions; privileged-session idle timeout in the shell | `src/integrations/supabase/auth-middleware.ts`, `src/start.ts:24-29`, `src/components/AppShell.tsx` |
| Authorization | 165/165 server functions carry `requireSupabaseAuth`; 117 call `requirePermission`/`requireOrgPermission`; the rest are self-scoped or delegate to SQL functions that enforce authority with `auth.uid()` | server audit inventory |
| Row-level security | 63/63 tables RLS-enabled; 95 policies; no policy for `anon` or `PUBLIC`; 6 tables deny-all by design (`cron_secrets`, reminder/notice tables, `retention_archive`) | catalogue query on replayed DB; `verify-production.sql` B02/B03 PASS |
| Function exposure | 57 `SECURITY DEFINER` functions, all with fixed `search_path`; only `signup_open` executable by `anon`; EXECUTE revoked from PUBLIC by default since 0056 | catalogue query |
| Service role | `supabaseAdmin` only in `client.server.ts` (lazy proxy), imported dynamically inside handlers; zero static imports from client-shipped files | grep + server audit |
| Secrets in repo | `.env` is tracked but holds only the public URL, publishable key and project id; the service-role key was never committed (`git log -S`); a demo password is present in docs and the seed script | §3.4 |
| Transport/headers | HSTS, `X-Content-Type-Options`, `X-Frame-Options: DENY`, `Referrer-Policy`, CSP in report-only on every server response | `src/server.ts:63-98` |
| Audit trail | `audit_logs` append-only with TRUNCATE revoked (0097); critical actions fail if the audit row cannot be written; statutory reads audited | 0097; `src/lib/security.ts:recordAuditLog` |
| Dependencies | 16 known advisories (6 high); `xlsx` parses HR uploads | `bun audit` |

Overall: the application-layer and database-layer access model is well designed and verified by tests. The exploitable weaknesses are at the edges: the auth bootstrap trigger, operational scripts, residual direct-write grants, plaintext scheduler tokens, vulnerable spreadsheet parsing, and information leakage through error messages.

## 2. Findings by risk

### Critical

None confirmed as exploitable without preconditions. DB-01 (unrestorable backups) is rated P0 in the master list as a data-integrity risk rather than a security vulnerability and is covered in §4.

### High

| ID | Title | Evidence | Attack / impact | Remediation |
|---|---|---|---|---|
| DB-02 | Sign-up trigger re-links an existing employee to a new auth user with a matching email | `0022_allow_signup_for_existing_employee_records.sql:52-60`: `IF EXISTS (... user_id = NEW.id OR lower(email)=lower(NEW.email)) THEN UPDATE employees SET user_id = NEW.id WHERE lower(email)=lower(NEW.email) AND user_id IS DISTINCT FROM NEW.id`; runs AFTER INSERT on `auth.users`, before email confirmation; `employees.email` has no UNIQUE (DB-19). | If sign-up is open (`signup_open()` is the only anon-callable function and the app ships a sign-up form), creating an account with an address that matches an employee row re-points that row to the attacker's user, who then owns the payslips, documents and leave of the real employee, who is locked out. Exploitability depends on Supabase Auth settings (confirmation required, sign-ups enabled) which are outside the repository. | Restrict re-linking to `user_id IS NULL AND status = 'pending'`; gate on `email_confirmed_at`; unique index on `lower(email)`; cover in `real-db-signup-closed.test.ts`. |
| DB-03 | Demo seed can run against production and creates a known-password HR admin | `scripts/seed-company.ts:39` hard-codes `DEMO_PASSWORD` (redacted); `:2480` prefers `LOVABLE_DB_MIGRATION_URL` (production per `drizzle.config.ts`); `:2642-2643` `email_confirm: true`; no environment guard; `--rollback` deletes payroll data (`:3361`). `docs/SEEDED-ONBOARDING-GUIDE.md:127-129` publishes the same password (DOC-09). | One `bun run seed` with the normal `.env` plants 26 confirmed accounts including an `hr_admin` whose password is in the repository. | `ALLOW_SEED=1` plus host allow-list; random password printed once; never read the migration URL; remove password from docs. |
| DB-05 | Break-glass recovery script grants the wrong role, deletes all roles, writes no audit | `scripts/grant-admin.ts:74-79` deletes every `user_roles` row for the user then inserts `hr_admin`; `roles.assign`/`payroll.publish` are `admin`-scoped (`0068:140-151`); `:101-104` reactivates ignoring offboarding state; `:35` unpaginated `listUsers`. | Recovery leaves the organisation without `roles.assign`; strips manager/team-lead roles; reactivation re-opens attendance for a leaver; no trace in `audit_logs`. | Grant `admin` + `hr_admin` with `on conflict do nothing`; never delete; write an audit row; refuse non-active lifecycle states; fix ADR-0005 and the runbook. |
| DEP-01 | Vulnerable `xlsx@0.18.5` parses HR-uploaded files | `bun audit`: GHSA-4r6h-8v6p-xvw6 (prototype pollution), GHSA-5pgg-2g8v-p4x9 (ReDoS); parse sites `src/lib/bulk-upload.ts:40,101`, `src/routes/_authenticated/holidays.tsx:175,229`; no size cap before parsing (FE-54). The npm build is unmaintained since 2022. | A crafted spreadsheet from a compromised HR account or mailbox can pollute prototypes in the HR user's browser session or hang it. | Parse server-side with the SheetJS CDN build (0.20.x) or `exceljs`; enforce size and row caps. |
| DB-08 / FE-07 | Browser-side writes remain possible on money and configuration tables | Measured on the replayed schema: `authenticated` holds INSERT/UPDATE/DELETE on 35 tables; the effective write surface (grant + permissive policy) includes `salary_rules`, `employee_salary_history`, `fnf_settlements`, `fnf_clearances`, `payroll_run_overrides`, `approval_chains`, `approval_chain_stages`, `company_profile`, `company_holidays`, `teams`, `manager_teams`, `attendance_codes`, `leave_rules`, `notification_templates`, `work_shift_settings`. One screen already uses this (`ShiftPolicyPanel.tsx:28-37` updates `work_shift_settings` directly, succeeding without an `audit_logs` row). Thirteen more tables (`app_config`, `cron_secrets`, `cron_job_runs`, `permissions`, `role_permissions`, …) hold write grants with no write policy at all. | An HR token used via the Data API can alter salary history, F&F figures, payroll overrides or approval chains without server validation or audit; a future permissive policy on `role_permissions` would be one `GRANT` away from privilege escalation. Contradicts ADR-0028 and the migration 0066 narrative. | Revoke I/U/D from `authenticated` on every table the browser does not write (follow the 0090/0096 pattern); move the shift save into a server function; assert the grant matrix in `real-db-write-matrix.test.ts`. |
| DB-04 / SRV-12 | Approval paths bypass the payroll lock | SQL `transition_request` approve/force writes attendance and balances with no `payroll_locked_for()` (verified on the live function body); TS `override()` never calls `assertPayrollOpen`. | Integrity of finalized/published payroll inputs (ADR-0013) can be broken by an ordinary approver or a skip-level manager. | Add the lock check to both paths; real-DB test. |

### Medium

| ID | Title | Evidence | Remediation |
|---|---|---|---|
| DB-07 | Scheduler bearer tokens stored in plaintext and exported by backups | `0008:6-10` `cron_secrets.token text`; `backup-db.ts:36` includes it; `restore-db.ts:97` copies it. | Hash tokens (compare hashes in `cron-job.server.ts`); exclude from backups; rotate on restore. |
| DB-09 | `trigger_scheduled_route` posts tokens to any `app_config.app_base_url` | `0059:65-69`; only the path is validated; `app_config` restored verbatim. | Host allow-list; blank the URL on restore. |
| SRV-33 / FE-47 | Raw database error text reaches users | 202 `throw new Error(error.message)` sites, 16 bare rethrows; 48 `toast.error(e.message)`; `QueryState.tsx:43-46`. Messages include constraint names, column names and RLS policy names. | `dbError(error, fallback)` helper; translate known codes; generic client copy. |
| SRV-15 | `saveSalaryRule` spreads the raw payload into `update()` | `salary-rules.functions.ts:192-224`; unknown keys pass through; numerics not type-checked. HR-only, so integrity rather than escalation. | zod `.strict()` schema. |
| SRV-16 | Invite email `redirectTo` not sanitised in one path | `notify-email.functions.ts:28-29,105` accepts any http(s) URL; other invite paths use `sanitizeRedirectUrl`. Supabase's own allow-list is the remaining control. | Apply `sanitizeRedirectUrl`. |
| DB-13 / DB-14 | `admin` role excluded from storage policies and last-admin protection | Storage policies use `has_role('hr_admin')`; `guard_last_hr_admin` counts only `hr_admin` while `revoke_role_guarded` protects `admin` only for service-role callers. | Use `has_org_permission()`; one guard for both roles and operations. |
| SRV-13 / DB-29 | Parallel authority models | TS `ROLE_PERMISSIONS` and hard-coded `'hr_admin'` checks; SQL `transition_request` hard-codes approver roles. | Single source: `can()`. |
| DB-17 | `.env` tracked in git | Public values only today; it is the file developers are told to put the service-role key in. | `git rm --cached .env`; secret scanning in CI. |
| DB-23 | Full permission matrix readable by every signed-in user | `permissions`/`role_permissions` `USING (true)` (0068:20,38). | Scope to `roles.assign` holders or own roles. |
| SRV-21 | Unbounded array inputs | `batchDecideLeaveRequests`, `getRequestStageDetails`, `batchOverrideAttendanceEntries`, `bulkImportCompanyHolidays`. | `.max()` and chunking. |
| SRV-18 / FE-37 | Org-wide PAN/UAN/ESI/bank in one call, eagerly loaded on the Employees page | `employee.functions.ts:733-786`; `employees.tsx:139-149`. | On-demand per-employee fetch; mask account numbers. |
| SRV-49 | Retention purge is a single-person irreversible action | `retention.functions.ts:113-126`. | Second-person confirmation like publish and F&F. |
| DEP-06 | `zod` 3.25.76 memory-exhaustion advisory; 13 toolchain advisories | `bun audit`. | Upgrade; add `bun audit` to CI. |
| FE-54 | Spreadsheet/CSV imports have no size cap before in-browser parse | `BulkUploadFlow.tsx:159`, `holidays.tsx:296`. | Cap size and rows. |

### Low

| ID | Title |
|---|---|
| SRV-14 | Unscoped `hasPermission` treated as "is HR" (safe only while no team-scoped grant of those keys exists) |
| SRV-17 | Three admin-client reads of non-sensitive config with no permission gate (document the exception) |
| SRV-19 | PostgREST filter strings built from validated input (fragile pattern) |
| SRV-20 | Unescaped `ilike` wildcards in duplicate checks |
| SRV-23 | ECR export sanitisation lighter than CSV sanitiser |
| SRV-38 | Cron endpoints run a DB read per unauthenticated probe; no rate limit |
| SRV-39 | Heartbeat fetch without timeout, operator-controlled URL |
| DB-20 | `can_access_payslip_file(_user_id, …)` callable for any user id (existence oracle) |
| DB-21 | Legacy trigger functions still executable by `authenticated`; five invoker functions without `search_path` |
| DB-22 | Dead write policies remain where grants were revoked (a future GRANT re-opens them) |
| DB-28 | `has_role()` may not treat `alumni` as inactive (needs owner validation) |
| DB-32 | Service-role money-out actions produce no `audit_logs` row |
| FE-50 | Sign-up toast repeats Supabase text (possible enumeration if confirmations are off) |
| FE-52 | `public/_headers` carries no security headers for statically served paths |
| FE-53 | `localStorage` keeps looked-up employee names |
| HYG-09 | Dangling gitlink committed under `.claude/` |

## 3. Detailed review by control

### 3.1 Authentication and session
- Browser sessions live in `localStorage` (and a postMessage broker for Lovable preview). `previewAuthStorage.ts` validates `event.origin` against an allow-list and uses explicit `targetOrigin` — correct.
- Server functions require `Authorization: Bearer <jwt>` and validate with `auth.getClaims`; non-JWT tokens are rejected early.
- Password policy is mirrored server-side in `supabase/config.toml` (good); the rules shown in `set-password.tsx` differ from `security.ts` (FE-22).
- Privileged idle timeout exists in the shell; "stay signed in" does not broadcast to other tabs (FE-20).
- No open redirect: login always lands on `/home` (FE-02 is a UX cost of this).

### 3.2 Authorization and IDOR
- Every function that acts on a target employee uses `can(perm, employeeId)` (`claimReceiptUrl`, `listClaimsToApprove`, `updateOnboardingTask`, `submitClaim`, `setEmployeeShift`), or runs as the caller through SQL so `auth.uid()` rules apply. No IDOR was found in the reviewed functions.
- Residual risk is structural (SRV-13/DB-13/DB-29): two authority models that must be kept in sync by hand.

### 3.3 Input validation and injection
- No SQL string concatenation; PostgREST filter interpolations are regex- or uuid-validated (SRV-19).
- PDF text is hex-encoded (no content-stream injection); letters render as text; `dangerouslySetInnerHTML` is used only for the static theme script.
- CSV exports use `sanitizeCsvField` (formula-prefix guard) except the ECR format (SRV-23).
- Validation coverage is uneven: 129/165 functions validate, 11/40 files with zod (SRV-22).

### 3.4 Secrets and configuration
- Tracked `.env` (DB-17): public values only; confirmed by `git log -p -S SUPABASE_SERVICE_ROLE_KEY=` returning nothing.
- Demo password in `docs/SEEDED-ONBOARDING-GUIDE.md` and `scripts/seed-company.ts` (DOC-09/DB-03) — presence confirmed, value not reproduced.
- Cron tokens plaintext in DB and backups (DB-07); `LOVABLE_CRON_SECRET_PREVIOUS` and `CRON_HEARTBEAT_URL` undocumented (OPS-04).
- No hard-coded keys or project refs under `src/` apart from the public project id in `supabase/config.toml` and the Playwright fixture.

### 3.5 Data access and encryption
- PII columns (PAN, UAN, ESI, bank) are column-revoked from `authenticated` (0038, 0053) and served only through audited server functions; verified by `real-db-column-security` tests passing.
- Documents and payslips are in private buckets with 60 s signed URLs; magic-byte and size checks on uploads.
- `retention_archive` keeps archived PII indefinitely with no uniqueness (DB-24).
- Backups are plaintext JSON including tokens and PII (DB-07, OPS-09).

### 3.6 Headers, CORS, rate limiting
- Headers on all server responses (`src/server.ts`); CSP remains report-only pending removal of the inline theme script (`TODO` at `server.ts:90`, no ticket).
- CORS is not configured by the app (same-origin RPC; Supabase handles its own).
- No application rate limiting; Supabase Auth rate limits apply to login; cron endpoints do a DB read per probe (SRV-38).

### 3.7 Dependency and supply chain
- `bun audit`: 16 advisories; `xlsx` is the one with a direct untrusted-input path.
- `bunfig.toml` enforces a 24-hour minimum release age (good).
- 17 lockfile tarballs resolve to Lovable's private mirror (OPS-02): integrity hashes protect against tampering but availability and reproducibility depend on a third party.
- `.agents/skills` vendors 102 third-party files that are executed as agent instructions (HYG-02).

## 4. Data-integrity and resilience risks with security impact

| ID | Risk |
|---|---|
| DB-01 (P0) | Restore fails on the first finalized payroll run because 0082/0091 triggers refuse the rows; backups are effectively unrestorable for the real data shape. Last recorded drill predates these triggers. |
| DB-16 | Backup is not a consistent snapshot; restore nulls two-person evidence on F&F rows (0084) and duplicates reimbursement events (0096). |
| OPS-09 | No scheduled backup despite ADR-0011. |
| DB-11 | `NOT VALID` state-machine constraints never validated. |
| DB-26 | Overlap exclusion constraint created inside `EXCEPTION WHEN OTHERS`; a probe should confirm it exists in production. |

## 5. Security improvements (beyond fixes)

1. **One authority model**: generate `permissions.ts` from the database or delete it; forbid `has_role('hr_admin')` in SQL and `roles.includes` in TS by test (one such test already exists for TS).
2. **Grant matrix as code**: a single migration that revokes browser writes on all server-only tables, and a real-DB test that asserts the exact grant matrix so regressions fail.
3. **Hashed scheduler tokens and host allow-list** for `trigger_scheduled_route`.
4. **Error-message boundary**: a `dbError()` helper and a `toUserMessage()` mapper; a lint rule against `throw new Error(error.message)`.
5. **Operational scripts hardened**: environment guards, audit rows and role correctness in `seed-company.ts` and `grant-admin.ts`.
6. **CSP enforcement**: move the theme script to a nonce or external file and switch CSP from report-only to enforced.
7. **CI security gates**: `bun audit --audit-level high`, secret scanning, the real-DB access tests, and `verify-production.sql` against a replay.
8. **Threat model document** covering roles, trust boundaries (browser, server functions, SQL, cron, Lovable platform) and the residual risks accepted.
