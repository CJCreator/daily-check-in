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

1. **Full Schema Coverage**: Exports all 36 application tables including employees, payroll runs, payslips, leave balances, F&F settlements, audit logs, and system configuration.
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
2. **Foreign Key Dependency Ordering**: Restores tables in strict dependency order (e.g. `teams` -> `employees` -> `attendance_entries` -> `payroll_runs` -> `payslips`).
3. **Batched Upsert**: Inserts or updates records in chunks of 500 rows.
4. **Post-Restore Count Validation**: Asserts that table row counts in the database match or exceed the manifest counts.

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
