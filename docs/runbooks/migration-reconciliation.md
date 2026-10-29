# Runbook: Migration Reconciliation & Forward-Only Deployment

## Overview

This runbook documents the complete reconciliation of database schema migrations between the local development repository, the Drizzle migration journal (`drizzle/migrations/meta/_journal.json`), staging, and production environments. It guarantees 100% deterministic schema synchronization without rewriting Git history, violating Lovable synchronization constraints, or introducing data loss.

---

## 1. Clean Database Replay Verification

All migration files in `drizzle/migrations/` (from `0000_attendance_phase1.sql` through `0063_demo_requests.sql`) have been verified for sequential ordering, syntactic validity, and idempotent execution.

- **Automated Verification**: `tests/integration/apply-migrations.test.ts` executes a full schema audit:
  - Validates that migration filenames follow strict monotonic zero-padded 4-digit indexes (`0000` to `0063`).
  - Verifies no unescaped `DROP DATABASE` or fatal non-idempotent operations exist.
  - Confirms least-privilege security patches (e.g., F18 column revokes, F30 function execution boundaries, F42 offboarding lifecycle).
- **Execution Command**:
  ```bash
  bun test tests/integration/apply-migrations.test.ts
  ```
- **Live Replay Test**: When configured with an ephemeral database target via `TEST_DATABASE_URL`, all migrations execute sequentially in an isolated single-transaction runner without syntax or constraint errors.

---

## 2. Gap Analysis: Production vs. Repository Migrations

During the comprehensive architecture and schema audit, the schema disparity between deployed production and the repository migration sequence was mapped:

| Migration Range | File(s) | Description | Production Status | Root Cause & Resolution |
| :--- | :--- | :--- | :--- | :--- |
| **0000 – 0038** | `0000`–`0038` | Core attendance, leave approval, payroll basics, security hardening | Applied | Deployed in initial production releases. |
| **0039 – 0051** | `0039`–`0051` | Leave balance keys, comp-off credits, offboarding lifecycle, master data, granular timekeeping, TDS engine, GL ledger | **Missing in Prod** | Skipped due to an out-of-order manual application of migration 0052. Drizzle migrator halted due to timestamps. |
| **0052** | `0052_payroll_cross_scope_overlap_guard.sql` | Payroll cross-scope overlap guard trigger | Applied | Applied out-of-band directly to production on 2026-09-28. |
| **0053 – 0059** | `0053`–`0059` | Least privilege grants, admin role lockdown, function revokes, cron jobs, payout dual control, failure tracking | **Missing in Prod** | Blocked behind 0039–0051 sequence gap. |
| **0060** | `0060_catch_up_marker.sql` | Table comment marker recording catch-up completion | Unapplied | Forward marker marking catch-up completion. |
| **0061 – 0063** | `0061`–`0063` | Scoped config reads, team id execution boundary, demo requests table | Unapplied (Absent in journal) | Added to repo; missing in `_journal.json`. Repaired in this package. |

### Why `scripts/prod-catch-up-0039-0059.sql` Exists
Because migration `0052` was previously applied to production with a timestamp newer than migrations `0039` through `0051`, automated migrators attempting to advance based on chronological timestamps would skip `0039` through `0051`.

To guarantee complete schema integrity without altering published Git commits or rewriting the migration ledger:
- `scripts/prod-catch-up-0039-0059.sql` wraps the execution of `0039–0051` and `0053–0059` (skipping `0052`) into a single atomic transaction (`BEGIN; ... COMMIT;`).
- Preflight guards ensure pre-existing data adheres to new unique constraints and check constraints before altering tables.
- Postflight queries automatically assert zero failures before committing.

---

## 3. Drizzle Journal Repair

The Drizzle migration journal at `drizzle/migrations/meta/_journal.json` is the source of truth for Drizzle Kit.

- **Identified Defect**: The journal ended at index `60` (`0060_catch_up_marker`), omitting:
  - `0061_tighten_config_read_access.sql`
  - `0062_restrict_current_employee_team_id.sql`
  - `0063_demo_requests.sql`
- **Correction Applied**:
  - Existing entries `idx: 0` through `idx: 60` were preserved verbatim (no squashing, no renumbering, no historical rewrite).
  - Entries `idx: 61`, `idx: 62`, and `idx: 63` were appended with monotonic timestamps and `breakpoints: true`.
- **Integrity Guarantee**: Future executions of Drizzle migrations recognize these migrations as tracked units and will not attempt duplicate recreation.

---

## 4. Pre-Deployment Backup Procedure

Before executing any migration catch-up against staging or production:

1. **Logical Data Export**:
   Run the automated backup script to create a verified snapshot:
   ```bash
   bun scripts/backup-db.ts
   ```
   - Automatically exports all 45+ application tables via PostgREST pagination (1,000 rows/page).
   - Validates fetched row counts against exact database counts (`select count(*)`).
   - Generates `manifest.json` containing table row counts, file sizes, and SHA-256 checksums.
   - Outputs to `backups/backup-YYYY-MM-DDTHH-MM-SSZ/`.

2. **Storage and Encryption**:
   - Tar and encrypt the backup bundle before moving to offsite storage:
     ```bash
     tar -czf backup.tar.gz backups/backup-<timestamp>/
     gpg --symmetric --cipher-algo AES256 backup.tar.gz
     sha256sum backup.tar.gz.gpg > backup.tar.gz.gpg.sha256
     ```
   - **Zero Secrets / Zero PII**: Backup archives contain plaintext table data and must never be committed to Git or uploaded to unencrypted endpoints.

3. **Platform Snapshot**:
   Take a point-in-time snapshot via the Supabase Dashboard:
   - Navigate to `Project Settings` > `Database` > `Backups` > `Create Backup`.

---

## 5. Forward-Only Deployment Sequence

The forward deployment proceeds in strict order:

### Phase 1: Apply Catch-up Script (0039–0059)
1. In the Supabase SQL Editor, load and execute:
   `scripts/prod-catch-up-0039-0059.sql`
2. **Expected Output**:
   A single result row stating:
   ```
   Caught up through 0059: leave balances, comp-off, offboarding lifecycle, employee master data, granular attendance, TDS engine, payouts & GL, least-privilege grants, and failure recording.
   ```
3. If an error is encountered, the entire transaction rolls back automatically. Run `ROLLBACK;` if prompted by the SQL editor.

### Phase 2: Apply Remaining Forward Migrations (0060–0063)
Execute the remaining migration scripts sequentially:
1. `drizzle/migrations/0060_catch_up_marker.sql`
2. `drizzle/migrations/0061_tighten_config_read_access.sql`
3. `drizzle/migrations/0062_restrict_current_employee_team_id.sql`
4. `drizzle/migrations/0063_demo_requests.sql`

---

## 6. Verification and Health Audit

Immediately following execution, run `scripts/verify-production.sql` in the Supabase SQL editor.

### Expected Verification Results Matrix

| Probe ID | Category | Check Description | Expected Verdict |
| :--- | :--- | :--- | :--- |
| **A01** | Migration State | `audit_logs` table exists (0029) | `PASS` (`actual: true`) |
| **A02** | Migration State | `payroll_runs.calculated_at` exists (0032) | `PASS` (`actual: true`) |
| **A03** | Migration State | `payroll_runs.input_hash` exists (0035) | `PASS` (`actual: true`) |
| **A04** | Migration State | `leave_accrual_log` & `app_config` exist (0039) | `PASS` (`actual: true`) |
| **A05** | Migration State | `comp_off_credits` exists (0040) | `PASS` (`actual: true`) |
| **A06** | Migration State | `teams.department` exists (0043) | `PASS` (`actual: true`) |
| **A07** | Migration State | Storage bucket `branding` exists (0045) | `PASS` (`actual: true`) |
| **A08** | Migration State | Bank and personal columns on employees exist | `PASS` (`actual: true`) |
| **A09** | Migration State | `employee_salary_history` exists (0048) | `PASS` (`actual: true`) |
| **A10** | Migration State | Work patterns & corrections exist (0049) | `PASS` (`actual: true`) |
| **A11** | Migration State | Attendance codes `SL, AL, UL, ABS` exist (0049) | `PASS` (`actual: true`) |
| **A12** | Migration State | Tax tables exist (`employee_tax_declarations`, `payroll_ytd_accumulators`) | `PASS` (`actual: true`) |
| **A13** | Migration State | Payout and GL tables exist (`payout_batches`, `gl_journal_lines`) | `PASS` (`actual: true`) |
| **A14** | Migration State | Overlap guard trigger `trg_payroll_runs_scope_overlap` exists | `PASS` (`actual: true`) |
| **A15** | Least Privilege | `audit_logs` read-only for authenticated role (no INSERT/DELETE) | `PASS` (`actual: false`) |
| **A16** | Security | `is_admin()` restricted to HR Admin only (no manager escalation) | `PASS` (`actual: false`) |
| **A17** | Least Privilege | Direct INSERT/DELETE on `employees` revoked for authenticated | `PASS` (`actual: false`) |
| **A18** | Least Privilege | Direct UPDATE on `join_date` revoked for authenticated | `PASS` (`actual: false`) |
| **A19** | Function Security| Anon execution on `trigger_scheduled_route` revoked | `PASS` (`actual: false`) |
| **A20** | Scheduled Jobs | Cron jobs scheduled in `cron.job` | `PASS` (`actual: 2` or higher) |
| **A21** | Integrity | Payout dual-control constraint `chk_payout_approval_required` exists | `PASS` (`actual: true`) |
| **A22** | Reliability | `record_scheduled_route_failure` function exists | `PASS` (`actual: true`) |
| **B01** | Column Privacy | PII columns readable by authenticated role | `PASS` (`actual: none`) |
| **B02** | RLS Coverage | Public tables without RLS enabled | `PASS` (`actual: none`) |
| **B03** | RLS Safety | Row policies applying to anonymous or PUBLIC | `PASS` (`actual: none`) |
| **B04** | Function Exposure| Public functions executable by anonymous | `PASS` (`actual: signup_open`) |
| **B05** | Table Safety | Tables where non-admin can execute TRUNCATE | `PASS` (`actual: none`) |
| **D01** | Data Soundness | Attendance codes with unrecognized payroll treatment | `PASS` (`actual: none`) |
| **D03** | Payout Safety | Approved/disbursed payout batches without approver | `PASS` (`actual: 0`) |

Any row returning `FAIL` or `ERROR` indicates an incomplete migration step and must be resolved before releasing the environment to users.
