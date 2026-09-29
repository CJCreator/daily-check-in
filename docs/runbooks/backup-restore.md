# Runbook: Database Backup and Restore

## Overview

This runbook describes the operational procedure for backing up and restoring the CheckInDaily Supabase/PostgreSQL database. It fulfills audit finding **F19** (WP6 - Data integrity and operations).

---

## 1. Backup Procedure

### Execution

Run the backup script via `bun`:

```bash
bun scripts/backup-db.ts
```

### What Happens:

1. **Full Schema Coverage**: Exports every application table (45 at migration 0059), including employees, payroll runs, payslips, tax declarations and year-to-date tax, salary history, payout batches, the general ledger, leave balances, F&F settlements, audit logs and system configuration. `tests/integration/real-db-backup-coverage.test.ts` fails if a migration adds a table that is not in the list, so a new table cannot be silently left out of backups.
2. **PostgREST Pagination Safeguard (F35/F19)**: Queries rows in 1,000-row pages using `fetchAll`. A truncated backup is strictly forbidden.
3. **Exact Row Count Assertion**: Compares fetched rows with `select('*', { count: 'exact', head: true })`. If any row is missing or dropped, the backup fails immediately and exits non-zero (`exit 1`).
4. **Integrity & Checksum Manifest**: Calculates SHA-256 hashes for each exported JSON file and writes `manifest.json` detailing row counts, byte sizes, and checksums.
5. **Destination**: Exports into `backups/backup-YYYY-MM-DDTHH-MM-SSZ/`.

---

## 2. Restore Procedure

### Execution

To restore from an existing backup directory:

```bash
bun scripts/restore-db.ts ./backups/backup-<timestamp>
```

### What Happens:

1. **Manifest & Checksum Verification**: Reads `manifest.json` and computes SHA-256 for every backup file. If any file has been modified or corrupted, the restore aborts immediately before any database writes.
2. **Empty-target guard**: A restore is for an empty database. It refuses to run, and writes nothing, if any business table already holds rows (pass `allowNonEmpty` in code only if you are certain). Upserting a backup over live data can silently overwrite it.
3. **Seeded configuration is replaced, not collided with**: A freshly migrated database already contains rows the migrations create (attendance codes, the org salary rule, the default team, leave rules, templates, cron tokens...). Rows in those tables that are not in the backup are removed and the backup's are written, so the backup's ids are the ones other tables refer to.
4. **Foreign Key Dependency Ordering**: Restores tables in dependency order. `tests/integration/real-db-backup-coverage.test.ts` checks the order against the live schema.
5. **Two passes for the rows that cannot be written in final form**: `teams.lead_employee_id` and the manager columns on `employees` reference forward, so they are written as NULL and filled in afterwards. A posted journal entry is written as a draft and posted once its lines are in; an approved or disbursed payout batch is written as a draft and completed after its transfers (database rules from migration 0058 forbid creating those rows already finished).
6. **Batched Upsert**: Inserts records in chunks of 500 rows.
7. **Post-Restore Count Validation**: Asserts that table row counts in the database match or exceed the manifest counts.

### Assumptions and limits (read before relying on this)

- **Supabase Auth must have survived.** Users live in the `auth` schema, which this export does not contain. Employees and roles refer to them, so the restore target must already hold the same auth users (a restore into the same project after data loss, or a target seeded with the same ids).
- **Files are not backed up.** Only database rows are exported, not objects in Storage buckets (for example the company logo). Payslips and settlement documents are regenerated from data.
- **The backup contains secrets in clear text**: `cron_secrets` holds the scheduler tokens and the tables hold PII (see section 3). Encrypt it before it leaves the machine, and rotate the cron tokens after any restore into a different environment.
- **Number formatting**: values in unconstrained `numeric` columns come back with equal value but without trailing zeros (`2` for `2.0`), because they pass through JSON.
- **This is a logical export, not a substitute for platform backups.** Keep the Supabase project's own daily backups and point-in-time recovery enabled; use this tool for portable, inspectable copies and for rehearsing recovery.

### After any restore

1. Confirm at least one HR admin exists: `select count(*) from public.user_roles where role = 'hr_admin';`. With none, the next person to sign up becomes HR admin (ADR 0005, addendum), so do this **before** re-opening sign-in.
2. Run `scripts/verify-production.sql` in the SQL editor; every PASS/FAIL row should be PASS.
3. Check System Health for the scheduled jobs; a restored `app_config.app_base_url` may point at the wrong environment.

---

## 2b. Recovery drill

`scripts/dr-drill.ts` rehearses a restore: it backs up a source, restores into an empty migrated target and compares the row count of every table. It uses the real backup and restore code. Run it after any change to the backup or restore tooling or to the schema, and at least once a quarter.

```bash
DRILL_SOURCE_URL=... DRILL_SOURCE_KEY=... DRILL_TARGET_URL=... DRILL_TARGET_KEY=... bun scripts/dr-drill.ts
```

**Local rehearsal (no cloud project needed).** Two throwaway Postgres containers, each migrated with `tests/integration/apply-migrations.test.ts`, each fronted by PostgREST:

```bash
docker run -d --name drill-src -e POSTGRES_PASSWORD=postgres -p 54329:5432 public.ecr.aws/supabase/postgres:17.6.1.064
docker run -d --name drill-dst -e POSTGRES_PASSWORD=postgres -p 54330:5432 public.ecr.aws/supabase/postgres:17.6.1.064
# migrate each:  TEST_DATABASE_URL=postgresql://supabase_admin:postgres@127.0.0.1:<port>/postgres bun test tests/integration/apply-migrations.test.ts
# give the same auth users to both (with `SET LOCAL session_replication_role = replica`), seed the source,
# set the `authenticator` role password, then run a PostgREST container per database with
#   PGRST_DB_URI=postgres://authenticator:postgres@host.docker.internal:<port>/postgres
#   PGRST_JWT_SECRET=<32+ chars>  PGRST_DB_SCHEMAS=public  PGRST_DB_ANON_ROLE=anon
# and sign a service_role JWT with that secret. Then run the drill with DRILL_BARE_POSTGREST=1.
```

**Last recorded drill (2026-09-29, local rehearsal, migrations 0000 to 0059):** 45 tables and 63 rows restored, every table matched row for row, and a content hash of each table matched except `salary_rules`, which differs only in numeric formatting (`2.0` versus `2`). The first attempt, with the tooling as it stood before this fix, failed at the third table (`salary_rules`, a unique-key collision with the migration-seeded row) and left eighteen tables empty. That failure, and nine tables missing from the backup entirely, are audit finding N10.

---

## 3. Data Security and PII Protection

> [!WARNING]
> Database backups contain sensitive Personally Identifiable Information (PII) and statutory compensation details:
>
> - Employee names, personal email addresses, phone numbers
> - PAN, UAN, Aadhaar, and bank account details
> - Base salaries, statutory deductions (PF, ESI, PT, TDS), and F&F settlement calculations

### Storage & Encryption Guidance:

1. **Git Exemption**: The `backups/` directory is strictly ignored in `.gitignore`. Never commit or push raw backup data to any Git repository or public storage.
2. **Encryption at Rest**:
   Before archiving or transferring backups off-site, compress and encrypt using modern encryption tools such as `age` or `gpg`:
   ```bash
   tar -czf - ./backups/backup-<timestamp> | age -r <public-key> > backup-<timestamp>.tar.gz.age
   ```
3. **Access Control**:
   - Access to unencrypted backups must be restricted to authorized HR administrators and lead infrastructure engineers.
   - Remote storage (e.g., S3/GCS bucket) must have server-side encryption enabled (AES-256 or KMS CMEK) and bucket-level immutability / retention locks.
