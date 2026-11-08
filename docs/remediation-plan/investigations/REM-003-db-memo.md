# REM-003 — Database hypotheses investigation memo

Task: REM-003 (Batch 0 / wave a). Owner role: database-integrity.
Findings: DB-27, DB-28, DB-26, DB-02, SRV-16 (rows from `docs/repository-audit/MASTER_FINDINGS.csv` on `rem/integration-0`).
Scope: read-only investigation. No edits to `src/`, `drizzle/`, `scripts/` or `tests/`.

## 1. Method

- Migrations replayed in order (`drizzle/migrations/*.sql`, 0000–0098) on a throwaway local PostgreSQL 16 cluster, database `rem003`, with a Supabase shim (roles `anon`/`authenticated`/`service_role`, `auth.users`, `auth.uid()`, `storage` and `cron` stubs). No hosted or production database was touched.
- Replay limits: `pg_cron` and `pg_net` are not installed locally, so the cron scheduling statements (0008, 0039, 0057, 0081, 0090, 0092, 0094) error on `cron_secrets`. Those errors are scheduler-only. Migrations 0022, 0035, 0042, 0052, 0077, 0080 and 0081 replayed with no errors.
- Behavioural probes ran inside `BEGIN … ROLLBACK` (DB-02, DB-28), with a two-session race for DB-26. Probe SQL lives only in `/tmp/rem003-pg/` and is not committed.
- Source evidence is from this worktree (HEAD `4755274`). Finding rows cite some migration line numbers that no longer match this tree. Those are listed in section 5.

## 2. Summary

| ID | Sev (CSV) | Status | Disposition | One-line rationale |
|---|---|---|---|---|
| DB-02 | P1 | Confirmed | Fix | Sign-up with a matching e-mail re-links an existing employee row that already belongs to another auth user. |
| SRV-16 | P2 | Confirmed (partial); owner input | Fix | Server accepts any http(s) `redirectTo` for invite e-mails. Exploitability depends on the hosted Auth redirect allow-list, which is not in the repo. |
| DB-26 | P3 | Confirmed | Fix | Cross-scope overlap guard is check-then-insert and was reproduced as a race. The exclusion constraint does not cover org-wide versus team scope. |
| DB-27 | P3 | Confirmed (comp codes); owner input on rule | Fix (comp codes) / Defer (CL) | Comp-leave overdraw (HCL/CCL) has no LOP branch and no DB or approval-time guard. CL overdraw is intentionally converted to LOP. |
| DB-28 | P3 | Refuted for app path; invariant gap confirmed | Enhance | Settlement sets `active = false` in the same UPDATE that sets `alumni`. The DB has no invariant tying the two. |

## 3. Per-finding evidence

### DB-02 — handle_new_user() re-links an existing employee to any new auth user with a matching e-mail (P1)

Status: **Confirmed.**

- Live definition is the latest `CREATE OR REPLACE` in `drizzle/migrations/0022_allow_signup_for_existing_employee_records.sql`. The first-user branch (lines 13–39) is guarded by `user_id IS NULL`. The post-bootstrap branch is not.
- Lines 54–63: `IF EXISTS (SELECT 1 FROM employees WHERE user_id = NEW.id OR lower(email) = lower(NEW.email))` then `UPDATE employees SET user_id = NEW.id WHERE lower(email) = lower(NEW.email) AND user_id IS DISTINCT FROM NEW.id`. There is no `user_id IS NULL` filter, so an employee already linked to another auth user is re-pointed to the new one.
- Trigger: `drizzle/migrations/0000_attendance_phase1.sql:205-207`, `AFTER INSERT ON auth.users`. It fires on the row insert, before any e-mail confirmation.
- No unique index on `employees.email` or `lower(email)` exists in any migration (grep of `drizzle/migrations/*.sql`). `employees.email` is `NOT NULL` only (`0000_attendance_phase1.sql:20`).
- Probe (rolled back): employee `victim@example.test` linked to auth id `…b1`. Inserting auth user `VICTIM@example.test` (`…c1`) moved the row to `…c1`. Victim-linked row count afterwards: 0.
- Exploitability depends on Auth settings, which the repo does not contain (see section 4). If sign-up is open at the Auth API and confirmations are off, the attacker takes over the record. If confirmations are on, the attacker still removes the real user's link immediately (lock-out), and gains the record only after confirming the mailbox.

Recommendation: restrict branch 2 to `user_id IS NULL AND status = 'pending'` and delete the re-link UPDATE for linked rows. Add a unique index on `lower(email)` for non-archived employees, after a duplicate check on hosted data. Require e-mail confirmation (owner setting). Disposition: **Fix** (P1).

### SRV-16 — sendNotificationEmails does not sanitize redirectTo (P2)

Status: **Confirmed (partial). Needs owner input** on the Auth redirect allow-list.

- `src/lib/notify-email.functions.ts:29-30` validates only `/^https?:\/\//` on `redirectTo`.
- `src/lib/notify-email.functions.ts:36` stores it unchanged. It is used as the invite `redirectTo` (line 103) and as the base of the e-mail body link (line 88, `appUrl: data.redirectTo.replace(/\/set-password$/, "")`).
- Other invite paths sanitize it: `src/lib/employee.functions.ts:851-855` calls `sanitizeRedirectUrl`. `src/lib/onboarding.functions.ts:34` and `src/lib/bulk-onboarding.functions.ts:355` do the same. `sanitizeRedirectUrl` (`src/lib/security.ts:149-200`) requires `/set-password` or `/auth` and the app origin. The notify path does not call it.
- The UI sends `${window.location.origin}/set-password` (`src/components/NotifyDialog.tsx:41-46`). The exposure is a direct call to the server function by a caller who passes the scope check (any HR user, or a manager for their own teams).
- Supabase only honours `redirectTo` if it is on the project's Redirect URL allow-list. `supabase/config.toml` sets only `minimum_password_length` and `password_requirements` (lines 7–9). The allow-list is therefore hosted-dashboard state, not in the repo.

Recommendation: call `sanitizeRedirectUrl` in the validator, as the other invite paths do. The `/set-password` path matches its rule, so the UI flow is unaffected. Disposition: **Fix** (P2, small).

### DB-26 — Payroll overlap exclusion constraint created inside EXCEPTION WHEN OTHERS; trigger is check-then-insert (P3)

Status: **Confirmed.**

- `drizzle/migrations/0035_payroll_lifecycle_and_constraints.sql:29-46`: `CREATE EXTENSION btree_gist` and the constraint `payroll_runs_no_overlap` (EXCLUDE on `coalesce(team_id, zero-uuid) WITH =`, `daterange WITH &&`) sit inside `DO $$ … EXCEPTION WHEN OTHERS THEN RAISE NOTICE`. If creation fails, the migration succeeds with only a NOTICE.
- The exclusion key maps org-wide runs (`team_id IS NULL`) to the zero UUID. An org-wide run and a team run therefore never conflict in the constraint.
- `drizzle/migrations/0052_payroll_cross_scope_overlap_guard.sql:1-19`: `trg_payroll_runs_scope_overlap` (BEFORE INSERT OR UPDATE) covers cross-scope overlap with an `EXISTS` check. It is check-then-insert under READ COMMITTED.
- Replay: constraint present, `btree_gist` installed. Trigger present. Probe: with the trigger disabled, the constraint alone rejects a same-team overlap (`conflicting key value violates exclusion constraint "payroll_runs_no_overlap"`). With the trigger enabled, the trigger rejects it first.
- Race reproduced: session A inserts an org-wide run (`2030-01-01..01-31`, team NULL) and holds the transaction open. Session B then inserts a team run (`2030-01-15..02-14`) and commits. Both commit. Result: 2 overlapping committed rows.
- No probe or health check for the constraint exists in the repo. `grep payroll_runs_no_overlap` finds only the migration.

Recommendation: (a) take a transaction-scoped advisory lock on a fixed key in the 0052 trigger, before the `EXISTS` check, to serialise payroll-run inserts; (b) replace `EXCEPTION WHEN OTHERS` in 0035 with a hard failure, or record the constraint state somewhere checkable; (c) add a catalogue probe for `payroll_runs_no_overlap` to REM-045. Disposition: **Fix**.

### DB-27 — Leave balances can go negative; comp-off approval trusts caller-supplied approver id (P3)

Status: **Confirmed** for comp codes (HCL/CCL). **Needs owner input** on the negative-balance rule per code. The comp-off approver point is confirmed as defence-in-depth only.

What the code does:

- No CHECK constraint on balances. `leave_balances` (`0014_restore_statutory_holidays_leave_balances_cron.sql:49-58`, later altered by 0018 and 0039) has no check. Probe: `SELECT … FROM pg_constraint WHERE contype='c'` on `leave_balances` returns 0 rows.
- Debit at approval is unguarded. `drizzle/migrations/0077_transition_request.sql:585-590`, `0083_leave_cancellation.sql:554`, `0086_regularization.sql:358`: `UPDATE leave_balances SET used_days = used_days + v_weight` after `lock_leave_balance`, with no sufficiency check.
- The only sufficiency check is at request submission: `src/lib/approvals.functions.ts:313-342`. It reads `closing_balance` minus pending requests, without a lock, and only when `rule.requires_balance_check` is true (`resolveLeaveRule` result, line 313).
- LOP branch exists for CL-type codes only. `src/lib/attendance.ts:165`: `HCL` and `CCL` map to `comp_leave`, and every other `leave_deduction` code maps to `casual_leave`. `src/lib/payroll.ts:526-545` converts `casual_leave` excess into `loss_of_pay_days`. `payroll.ts:702` only reports `comp_leave` (`comp_off_days`). It is never charged.
- So CL overdraw is converted to LOP (intended). HCL/CCL overdraw is neither charged nor blocked.
- Comp-off approval: `drizzle/migrations/0080_accrual_atomic.sql:92-136` takes `p_approver_user_id` and writes it to `approved_by`. Execute is restricted to `service_role` (lines 145-148). The app passes `context.userId` after `requirePermission('leave.balance.adjust')` (`src/lib/leave-balance.functions.ts:72-101`, `src/lib/leave-balance.server.ts:711-713`). The id is server-derived today.

Recommendation (for D8, which says block negatives unless an LOP branch exists):
- Do not add `CHECK (closing_balance >= 0)`. It would break the intended CL-to-LOP conversion.
- For HCL/CCL, either extend the payroll LOP branch to `comp_leave` (preferred, consistent with CL), or block at approval with the same message as the submit check.
- Add a non-negativity CHECK on `carried_forward_days`, `accrued_days` and `used_days` after a hosted data check.
- Inside `0080`, derive the approver from `auth.uid()` when present, or assert the caller's role. This is defence-in-depth.

Disposition: **Fix** for comp codes (small). **Defer** the CL behaviour (already handled by LOP). Owner decision needed on the rule (section 4).

### DB-28 — has_role() does not treat offboarding_status = 'alumni' as inactive (P3)

Status: **Refuted for the app path. Invariant gap confirmed.**

- `drizzle/migrations/0042_wp5_offboarding_lifecycle_and_work_session_lockout.sql:10-20`: `has_role` excludes `active = false OR offboarding_status = 'settled_and_archived'`. It does not mention `alumni`.
- Settlement (`src/lib/fnf.functions.ts:1171-1175`) sets `offboarding_status: "alumni"` and `active: false` in the same UPDATE. Alumni therefore lose roles at settlement.
- Only one writer of `alumni` exists in `src/`. No app path sets `active` back to true on employees (`locations.functions.ts:105` writes a different table).
- Probe (rolled back): `alumni` with `active = true` plus `hr_admin` gives `has_role = true`. After `active = false`, `has_role = false`. So the gap is real if `active` is ever left true with `alumni`, which the app does not do. Nothing in the DB enforces the pairing.
- `has_org_permission` (`0074_hr_policies_on_permissions.sql`) and `can()` (`0068`) both call `has_role`, so the gap would propagate.

Recommendation: add `CHECK (offboarding_status <> 'alumni' OR active = false)` on `employees` (or the D8 change: add `alumni` to the `has_role` exclusion). Disposition: **Enhance** (low effort, defence-in-depth). Not a P3 live exposure.

## 4. Owner input needed

1. Hosted Auth settings (not in `supabase/config.toml`): `enable_signup` (is the Auth API open to sign-up?), `enable_confirmations` (e-mail confirmation required?), and the Redirect URL allow-list plus Site URL. These decide DB-02 and SRV-16 severity.
2. Read-only hosted check: `SELECT 1 FROM pg_constraint WHERE conname = 'payroll_runs_no_overlap'` and `SELECT 1 FROM pg_extension WHERE extname = 'btree_gist'`. Required for DB-26, since the replay is local only.
3. Hosted duplicate check: `SELECT lower(email), count(*) FROM employees GROUP BY 1 HAVING count(*) > 1`. Required before the DB-02 unique index.
4. Negative-balance rule per code (D8 follow-up): should HCL/CCL overdraw become LOP, or be blocked? CL is already LOP.
5. Whether `ARCHITECTURE_RECOMMENDATIONS.md` §6 item 5 ("treatment of negative balances", line 142 of `docs/repository-audit/ARCHITECTURE_RECOMMENDATIONS.md` on `rem/integration-0`) is the same decision as item 4.

## 5. Stale finding references

MASTER_FINDINGS cites line numbers that do not match this tree. Migration numbers are the same, but contents differ:
- DB-27 cites `0077` lines 558-560. In this tree, 0077 is `transition_request`, and the debit is at 0077:590. The comp-off approval function is in 0080:92-136 (matches).
- DB-02 cites 52-60. The branch is at 54-63.
- DB-26 cites 33-48 for 0035. The DO block is 32-46.

## 6. Acceptance criteria

- Replay migrations on a throwaway Postgres and query catalogue for `payroll_runs_no_overlap`: **met.** Present after replay, `btree_gist` installed, probes in section 3. Cron-only replay errors noted in section 1.
- Document Auth settings needed from owner: **met.** Section 4 items 1-3.
- Recommend CHECK/branch for balances: **met.** Section 3, DB-27.
- Probes added to REM-045 if constraint absent: **constraint is present locally; probe recommended** (DB-26(c)). Hosted state unverified (section 4 item 2).

## 7. Recommended dispositions (summary)

- DB-02: Fix (P1). Restrict the re-link branch, unique `lower(email)` index, confirmation.
- SRV-16: Fix. Apply `sanitizeRedirectUrl`. Owner confirms the allow-list.
- DB-26: Fix. Advisory lock in the 0052 trigger, a hard-fail DO block, and a REM-045 probe.
- DB-27: Fix for HCL/CCL (LOP branch or approval block). Defer CL (already LOP). Owner decides the rule.
- DB-28: Enhance. Invariant `alumni => active = false`. D8 `has_role` change is consistent.
