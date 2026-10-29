# Runbook: Staging & Production Schema Baseline

## Overview

This runbook establishes a validated baseline schema across staging and production environments for CheckInDaily. It outlines the human-gated prerequisite procedure required before applying functional enhancements or performance refactors.

---

## 1. Staging Environment Provisioning

To ensure staging is an exact mirror of production:

1. **Supabase Project Creation**:
   - Create a dedicated staging project in the Supabase Dashboard: `checkindaily-staging`.
   - Configure region matching production (e.g. `ap-south-1`).

2. **Extensions Setup**:
   Ensure required database extensions are enabled in staging:
   ```sql
   CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
   CREATE EXTENSION IF NOT EXISTS "pg_cron";
   CREATE EXTENSION IF NOT EXISTS "pg_net";
   ```

3. **Storage Buckets**:
   Create the required storage buckets via the dashboard or SQL editor:
   - `branding` (public read, authenticated write)
   - `payslips` (private, accessed via signed URLs or helper functions)

4. **Environment Variables**:
   Export staging credentials to `.env.staging`:
   ```bash
   SUPABASE_URL="https://<staging-ref>.supabase.co"
   SUPABASE_ANON_KEY="<staging-anon-key>"
   SUPABASE_SERVICE_ROLE_KEY="<staging-service-role-key>"
   DATABASE_URL="postgres://postgres:<password>@db.<staging-ref>.supabase.co:5432/postgres"
   ```

---

## 2. Forward-Only Migration Catch-Up Sequence

Production and staging must follow a forward-only progression without squashing or rewriting commits.

### Step 2.1: Transactional Catch-Up (0039–0059)
Execute `scripts/prod-catch-up-0039-0059.sql` in the Supabase SQL Editor.
- Runs in an all-or-nothing transaction block (`BEGIN ... COMMIT`).
- Applies migrations `0039` through `0051`, safely skips `0052` (already present), and applies `0053` through `0059`.
- Confirms preflight integrity (checks for existing leave balance duplicates and clock anomalies).
- Records entries in `drizzle.__drizzle_migrations` if present.

### Step 2.2: Forward Migrations (0060–0063)
Apply subsequent migrations individually in strict order:
1. `0060_catch_up_marker.sql`: Records table comment marking 0059 completion.
2. `0061_tighten_config_read_access.sql`: Scopes leave rules, chains, and catalog reads to relevant roles.
3. `0062_restrict_current_employee_team_id.sql`: Revokes anon execution on helper function.
4. `0063_demo_requests.sql`: Creates `public.demo_requests` table for landing page leads.

---

## 3. Schema Verification via `scripts/verify-production.sql`

Run the read-only audit script `scripts/verify-production.sql` in the SQL Editor.

### Gate Requirement: Zero `FAIL` Rows
All checks from A01 through D05 must return `PASS` or `INFO`:
- **A01 – A22**: Confirm all migration tables, columns, constraints, triggers, and scheduled jobs exist.
- **B01 – B05**: Confirm RLS lockdown:
  - `B01`: No PII columns (`base_salary`, `pan`, `uan`, etc.) readable by `authenticated`. Verdict: `PASS` (`none`).
  - `B02`: Public tables without RLS. Verdict: `PASS` (`none`).
  - `B03`: Public policies granting access to anon or public. Verdict: `PASS` (`none`).
  - `B04`: Public functions executable by anon. Verdict: `PASS` (`signup_open`).
  - `B05`: Truncate privileges for anon or authenticated. Verdict: `PASS` (`none`).
- **D01 – D03**: Data consistency checks (no illegal attendance codes, zero approved payout batches without approver).

### Automated Role Matrix Testing
Run the real-database integration suites against staging:
```bash
TEST_DATABASE_URL="$DATABASE_URL" bun test tests/integration/real-db-read-matrix.test.ts
TEST_DATABASE_URL="$DATABASE_URL" bun test tests/integration/real-db-write-matrix.test.ts
```
Expected: All role assertions pass for `employee`, `team_lead`, `manager`, and `hr_admin`.

---

## 4. Backup & Disaster Recovery Drill

A disaster recovery drill must be verified on staging before production changes.

### Step 4.1: Export Logical Backup
```bash
SUPABASE_URL="$STAGING_URL" SUPABASE_SERVICE_ROLE_KEY="$STAGING_KEY" bun scripts/backup-db.ts
```
- Fetches all 45+ tables in 1,000-row pages.
- Verifies exact row count match against `select count(*)`.
- Generates `manifest.json` with SHA-256 checksums.

### Step 4.2: Backup Encryption
```bash
BACKUP_DIR=$(ls -dt backups/backup-* | head -1)
tar -czf "${BACKUP_DIR}.tar.gz" -C "$BACKUP_DIR" .
gpg --symmetric --cipher-algo AES256 "${BACKUP_DIR}.tar.gz"
sha256sum "${BACKUP_DIR}.tar.gz.gpg" > "${BACKUP_DIR}.tar.gz.gpg.sha256"
```

### Step 4.3: Restore Verification Drill
On an empty drill target database:
```bash
bun scripts/restore-db.ts "$BACKUP_DIR"
```
- Verifies SHA-256 checksums from `manifest.json` prior to any writes.
- Enforces empty-target guard (`allowNonEmpty: false`).
- Restores tables in strict dependency order defined by `RESTORE_TABLE_ORDER`.
- Executes deferred column restoration (resolving circular self-references on `teams` and `employees`).
- Asserts that post-restore table counts match or exceed manifest counts.

---

## 5. Production Smoke Test Checklist

Execute immediately following migration catch-up:

- [ ] **Authentication & Sign-in**: Log in as employee, team lead, manager, and HR admin.
- [ ] **Punch / Attendance Flow**:
  - Employee marks check-in for today.
  - Work session row is created with correct `check_in` time.
  - Break start and break end recorded.
  - Employee checks out.
- [ ] **Leave Request Lifecycle**:
  - Employee submits a leave request for tomorrow.
  - Team lead receives request in `/approvals` queue.
  - Team lead approves request; state transitions to approved.
  - Attendance entry automatically generated/updated.
- [ ] **Manager & Skip-Level Access**:
  - Manager views team attendance on `/report`.
  - Skip-level manager views multi-tier reports without permission error.
- [ ] **HR Admin Operations**:
  - HR Admin accesses `/payroll` and generates draft payroll run.
  - Employee master data records viewable with salary and statutory details.
- [ ] **Landing Page Demo Request**:
  - Submit demo request form on `/`.
  - Verify row is inserted in `public.demo_requests` via service role.
  - Verify client cannot query `demo_requests` directly via anon key.

---

## 6. Documented Restore Point

Before initiating production migration:
1. **Timestamp**: Record the exact UTC timestamp.
2. **Platform Snapshot ID**: Record Supabase manual backup reference.
3. **Logical Backup Path**: Record `backups/backup-<timestamp>/manifest.json` SHA-256 checksum.
4. **Git Commit SHA**: Target commit on current branch.
5. **Rollback Action**: If any unrecoverable error occurs, restore the snapshot from Supabase Dashboard > Database > Backups, or execute `restore-db.ts` from the verified backup directory.
