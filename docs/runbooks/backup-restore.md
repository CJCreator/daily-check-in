# Runbook: Database Backup and Restore

## Overview

This runbook describes how the CheckInDaily Supabase/PostgreSQL database is backed up and restored. It fulfills audit finding **F19** (WP6 - Data integrity and operations) and was revised for **REM-010** (findings DB-01, DB-16, OPS-09).

Both tools use a **direct Postgres connection**, not the REST API. A backup is one consistent snapshot. A restore is one transaction, written as the backup holds the rows, so the finalized payroll, two-person F&F and asset rules do not reject it.

The approval for the backup primary (REM-008 decision D4) is still open. Until the owner approves it, use this path as a rehearsed tool, and keep the Supabase project's own daily backups and point-in-time recovery enabled.

---

## 1. Backup Procedure

### Execution

```bash
BACKUP_DATABASE_URL='postgresql://<read-only role>@<host>:5432/postgres' bun scripts/backup-db.ts
```

Use a read-only role where you can. The connection string holds a password: keep it in the shell or a secret store and never paste it into a ticket or a commit.

### What Happens:

1. **One snapshot**: every table is read inside a single `REPEATABLE READ READ ONLY` transaction, in UTC. Writes that land during the backup are not split across tables.
2. **Full Schema Coverage**: every table in `ALL_DATABASE_TABLES` (63 at migration 0098), including employees, payroll runs, payslips, tax declarations, salary history, leave balances, F&F settlements, asset register, reimbursements, audit logs and system configuration. `tests/integration/real-db-backup-coverage.test.ts` fails if a migration adds a table that is not in the list.
3. **Exact row count**: each table's rows are checked against its `count(*)` in the same snapshot. A mismatch fails the backup.
4. **Integrity & Checksum Manifest**: SHA-256 for each JSON file, plus `manifest.json` with counts and sizes.
5. **Permissions**: the backup directory is created owner-only (0700) and every file is written 0600.
6. **Destination**: `backups/backup-YYYY-MM-DDTHH-MM-SSZ/`, which is git-ignored.

**Not done yet (OPS-09):** the backup is not scheduled, and it is not encrypted by the tool. See section 3 before it leaves the machine.

---

## 2. Restore Procedure

### Execution

Restore only into an **empty, migrated** database, on a direct connection:

```bash
RESTORE_DATABASE_URL='postgresql://<restore role>@<host>:5432/postgres' bun scripts/restore-db.ts ./backups/backup-<timestamp>
```

**Target guard.** The tool prints the target host before it writes anything. A loopback target (`localhost`, `127.0.0.1`, `::1`) needs no flag. Any other host is refused unless `RESTORE_ALLOW_REMOTE_HOST` is set to exactly that host, which is an owner decision. The host is taken from the connection as the driver resolves it, including any `host` query parameter, and no credential is printed.

### What Happens:

1. **Checksum verification first**: every file's SHA-256 is checked against the manifest before any write. A tampered or truncated file aborts the restore with nothing written.
2. **One transaction**: all tables are written in a single transaction. Any failure rolls back the whole restore, so the target is left empty, not half-filled.
3. **Triggers off, for that transaction only**: the restore runs with `session_replication_role = replica`. The guards on finalized payroll (0082), F&F second-person confirmation (0084), assets (0091), reimbursements (0096) and the audit log (0097) do not run, so the backup's rows go in exactly as they were, including the preparer and confirmer ids. Triggers are back on before the checks run. The restore refuses to write if the setting does not take.
4. **Empty-target guard**: refuses to run, and writes nothing, if any business table already holds rows (pass `allowNonEmpty` in code only if you are certain).
5. **Migration-seeded configuration is reconciled**: rows the migrations create (attendance codes, the default team, leave rules, templates, permissions, role permissions...) that the backup does not hold are removed, and the backup's rows are written. Matching is by primary key.
6. **Foreign-key ordering and two passes**: tables are restored in dependency order (`tests/integration/real-db-backup-coverage.test.ts` checks it against the live schema). `teams.lead_employee_id` and the manager columns on `employees` are written as NULL first and completed afterwards.
7. **Orphan check before commit**: with foreign keys no longer enforced by the write itself, every foreign key in `public` is checked for rows that point at a missing row. Any orphan aborts the restore.
8. **Post-restore hygiene**:
   - `cron_secrets` is never restored. The target keeps its own tokens, which are rotated again. The scheduled jobs use the new tokens; update any external scheduler that holds the old ones.
   - `app_base_url` is removed from `app_config`. The scheduled-route functions only test for NULL, so an empty value would be treated as a URL. Set `app_base_url` deliberately after the restore.
9. **Count check**: each table's count after the write must equal the backup's count.

### Assumptions and limits (read before relying on this)

- **Gate G0 (owner dependency, not yet verified).** Replica mode needs the restore role to be allowed to `SET session_replication_role`, which PostgreSQL normally restricts to superusers. Whether the hosted Supabase project's role can do this is **not verified**. The restore refuses to write if it cannot, so a failed gate is loud, not silent. If the hosted role cannot set it, the JSON path cannot keep payroll evidence and recovery must rely on point-in-time recovery alone. This is for the owner to confirm with a read-only probe on the hosted project.
- **Supabase Auth must have survived.** Users live in the `auth` schema, which this export does not contain. Employees and roles refer to them, so the target must already hold the same auth users (a restore into the same project after data loss, or a target seeded with the same ids).
- **Files are not backed up.** Only database rows are exported, not objects in Storage buckets (for example the company logo). Payslips and settlement documents are regenerated from data.
- **The backup contains PII and secrets in clear text** (see section 3). It is not encrypted by the tool.
- **Number formatting**: values in unconstrained `numeric` columns come back with equal value but without trailing zeros (`2` for `2.0`). The content digests in the drill compare numerics by value, so this is not a difference.
- **This is a logical export, not a substitute for platform backups.** Keep the Supabase project's own daily backups and point-in-time recovery enabled; use this tool for portable, inspectable copies and for rehearsing recovery.

### After any restore

1. Confirm at least one HR admin exists: `select count(*) from public.user_roles where role = 'hr_admin';`. With none, the next person to sign up becomes HR admin (ADR 0005, addendum), so do this **before** re-opening sign-in.
2. Set `app_base_url` in `app_config` to the environment you are restoring into. Until you do, scheduled jobs record "not configured" and send nothing.
3. Update any external scheduler that holds the old cron tokens (the restored target has new ones).
4. Run `scripts/verify-production.sql` in the SQL editor; every PASS/FAIL row should be PASS.
5. Check System Health for the scheduled jobs.

---

## 2b. Recovery drill

`scripts/dr-drill.ts` rehearses the whole path. It takes a snapshot of a **source**, restores it into an empty migrated **target**, and compares **every table by content digest**: the row count and a hash of every row, with numeric scale trimmed and timestamps compared in UTC. It also checks that no source cron token reached the target and that `app_base_url` is blank there. It uses the real backup and restore code.

The drill refuses any database that is not on loopback (`localhost`, `127.0.0.1`, `::1`). It never runs against a hosted or production database. Its working directory is `backups/dr-drill-*`, owner-only, and it is removed when the drill ends. Its output holds counts, digests and pass or fail lines only.

```bash
DRILL_SOURCE_DB_URL=postgresql://<role>@127.0.0.1:<port>/<source> \
DRILL_TARGET_DB_URL=postgresql://<role>@127.0.0.1:<port>/<empty target> \
DRILL_SEED_FIXTURE=1 \
bun scripts/dr-drill.ts
```

- `DRILL_SEED_FIXTURE=1` seeds the source, once, with the 0098 fixture: a finalized payroll run prepared by one HR user, an assigned asset, a returned asset, and a settled F&F prepared by one HR user and confirmed by another. Every state is reached through the triggers the app uses. The fixture uses fixed ids and is applied only if it is absent.
- The **target must be empty and migrated**. After a drill, rebuild it before running again. The restore refuses a populated target, which is the intended behaviour.
- Both databases must be migrated to the same schema (`tests/integration/apply-migrations.test.ts` replays every migration).

**Automated checks.** `tests/integration/real-db-backup-coverage.test.ts` runs the drill when `DRILL_SOURCE_DB_URL` and `DRILL_TARGET_DB_URL` are set. It also runs negative controls: changing one restored payslip must change its digest, and a plain (non-replica) insert of a payslip into a finalized run must be refused by the database.

**Local rehearsal (no cloud project needed).** Two throwaway Postgres 16 databases on a loopback port, each migrated with the same migrations. The Supabase-only pieces (the `auth` schema, the `authenticated`, `anon` and `service_role` roles, and the pg_cron and pg_net functions the migrations call) must be provided by a local shim, because a bare Postgres image lacks them. `tests/fixtures/storage-schema-shim.sql` supplies the storage tables. Nothing in the rehearsal reaches a hosted project.

**Rehearsal result:** to be attached by owner. No rehearsal result is recorded in this repository yet; a result is valid only with its command output, migration range and Postgres version attached. The Supabase image and the hosted G0 check have not been run.

**Earlier drill (2026-09-29, migrations 0000 to 0059):** 45 tables and 63 rows restored, and counts matched. That drill compared row counts only, and it predates the asset, reimbursement and F&F guards. It is not current evidence. The first attempt in that drill failed at `salary_rules` and left eighteen tables empty; that failure is audit finding N10.

---

## 3. Data Security and PII Protection

> [!WARNING]
> Database backups contain sensitive Personally Identifiable Information (PII) and statutory compensation details:
>
> - Employee names, personal email addresses, phone numbers
> - PAN, UAN, Aadhaar, and bank account details
> - Base salaries, statutory deductions (PF, ESI, PT, TDS), and F&F settlement calculations
> - Scheduler tokens in `cron_secrets` (excluded from restores; still present in backups)

### Storage & Encryption Guidance:

1. **Git Exemption**: The `backups/` directory is strictly ignored in `.gitignore`. Never commit or push raw backup data to any Git repository or public storage.
2. **Local permissions**: the backup and drill write owner-only directories and files. Do not copy them out of that mode to a shared location.
3. **Encryption at Rest**: the tool does not encrypt backups yet (OPS-09). Before archiving or transferring backups off-site, compress and encrypt using modern encryption tools such as `age` or `gpg`:
   ```bash
   tar -czf - ./backups/backup-<timestamp> | age -r <public-key> > backup-<timestamp>.tar.gz.age
   ```
4. **Access Control**:
   - Access to unencrypted backups must be restricted to authorized HR administrators and lead infrastructure engineers.
   - Remote storage (e.g., S3/GCS bucket) must have server-side encryption enabled (AES-256 or KMS CMEK) and bucket-level immutability / retention locks.
