# Backup and restore

This runbook covers the Complete Backup: a nightly encrypted copy of everything required to rebuild CheckInDaily.

- **Tables**: every table in `public`, read in one consistent snapshot.
- **Logins**: `auth.users`, `auth.identities`, and `auth.mfa_factors` (passwords and authenticator setups).
- **Files**: every object in the `payslips`, `employee-documents`, and `branding` buckets, plus any other bucket.

The Complete Backup contains PAN numbers, bank details, and salaries. Every file is encrypted before leaving GitHub Actions and uploaded only to a private bucket.

> [!CAUTION]
> Lost key means lost backups. Nobody can decrypt a backup without `BACKUP_ENCRYPTION_KEY`. Store an offline copy outside GitHub, such as in a password manager shared by two people.

Related files:

| Component                   | Path                                                      |
| --------------------------- | --------------------------------------------------------- |
| Nightly workflow            | `.github/workflows/backup.yml` (`30 20 * * *`, 02:00 IST) |
| Backup script               | `scripts/backup-db.ts`                                    |
| Restore script              | `scripts/restore-db.ts`                                   |
| Drill (test-restore) script | `scripts/dr-drill.ts`                                     |
| Manual cron fallback        | `.github/workflows/cron.yml`                              |

## A. Set up nightly backups (one time)

1. Create a separate Supabase project in the **Mumbai (`ap-south-1`)** region for backups only. Name it something like `daily-check-in-backups`. A separate project prevents a production incident from deleting backups.
2. Open **Storage** in that project and create a bucket named `complete-backups`. Leave **Public bucket** turned off. The workflow fails if the bucket is public.
3. Generate the encryption key on a local terminal:

   ```bash
   openssl rand -base64 32
   ```

   Save the output as `BACKUP_ENCRYPTION_KEY` in your password manager. Never commit it or send it in chat or email.

4. Open the production Supabase project and go to **Connect** > **Session pooler** (port `5432`). Copy the connection string with the database password filled in. Do not use the direct connection (GitHub runners cannot reach it) or the transaction pooler on port `6543` (it breaks snapshot consistency).
5. Open GitHub **Settings** > **Secrets and variables** > **Actions** > **New repository secret** and add these seven secrets:

   | Secret name                  | Value                                                |
   | ---------------------------- | ---------------------------------------------------- |
   | `BACKUP_DATABASE_URL`        | Production session pooler URL (port `5432`)          |
   | `SUPABASE_URL`               | Production project URL (`https://<ref>.supabase.co`) |
   | `SUPABASE_SERVICE_ROLE_KEY`  | Production `service_role` key                        |
   | `BACKUP_ENCRYPTION_KEY`      | Base64 32-byte key from step 3                       |
   | `BACKUP_STORAGE_URL`         | Backup project URL from step 1                       |
   | `BACKUP_STORAGE_SERVICE_KEY` | Backup project `service_role` key                    |
   | `BACKUP_BUCKET`              | `complete-backups`                                   |

6. Open **Actions** > **Complete Backup** > **Run workflow** to trigger the first backup. It finishes in 5 to 15 minutes.
7. Confirm the log prints table, login, and file counts followed by `SUCCESS: ... uploaded as complete-backup-<date-time>`. Verify the backup bucket contains a folder with that name filled with `.enc` files.

If the job fails, GitHub emails the repository owner. A failed run means no backup ran that night. Fix the cause the same day (usually a rotated password or key).

## B. Run the weekly check

1. Open **Actions** > **Complete Backup** and verify the last seven runs succeeded.
2. Open the latest run and check the counts. File counts should stay steady or grow, never drop to zero.
3. A line reading `(N deleted while the backup ran)` is normal when someone deleted a file during backup. If more than 1% of listed files fail to download, the job fails on purpose.

Old backups are not pruned automatically. Once a month, delete backup folders older than 90 days from the backup bucket. Keep the first backup of each month for one year. Double-check the folder date before deleting.

## C. Run the quarterly test restore (drill)

Run a test restore each quarter on a developer machine using throwaway local databases. `scripts/dr-drill.ts` refuses any host other than `localhost`, `127.0.0.1`, or `::1`.

The drill performs these steps:

1. Reads tables, logins, and file listings from a local source database.
2. Reads files from a local Storage API if configured, or uses built-in sample files (one per bucket).
3. Encrypts every file with a fresh random key, decrypts them, and verifies every checksum.
4. Restores tables and logins into a second empty local database.
5. Compares every table and login table row by row. Matching login rows prove passwords stayed intact.

Steps:

1. Start two throwaway Postgres containers using the same image documented in `tests/README.md`:

   ```bash
   docker run -d --name drill-src -e POSTGRES_PASSWORD=postgres -p 54331:5432 supabase/postgres:17.6.1.178
   docker run -d --name drill-tgt -e POSTGRES_PASSWORD=postgres -p 54332:5432 supabase/postgres:17.6.1.178
   ```

2. Apply all migrations (plus `tests/fixtures/storage-schema-shim.sql`) to both databases. Use `supabase_admin` because the drill writes to `auth.users`:

   ```bash
   TEST_DATABASE_URL=postgresql://supabase_admin:postgres@127.0.0.1:54331/postgres bun test tests/integration/apply-migrations.test.ts
   TEST_DATABASE_URL=postgresql://supabase_admin:postgres@127.0.0.1:54332/postgres bun test tests/integration/apply-migrations.test.ts
   ```

3. Run the drill:

   ```bash
   DRILL_SOURCE_DB_URL=postgresql://supabase_admin:postgres@127.0.0.1:54331/postgres \
   DRILL_TARGET_DB_URL=postgresql://supabase_admin:postgres@127.0.0.1:54332/postgres \
   DRILL_SEED_FIXTURE=1 bun scripts/dr-drill.ts
   ```

   If a local Supabase stack is running (`supabase start`), add `DRILL_STORAGE_URL=http://127.0.0.1:54321` and `DRILL_STORAGE_SERVICE_KEY=<local service key>` to include real local files.

4. Confirm the last line prints `[drill] PASSED`. The line above it prints the login and file counts verified.
5. Verify a real backup decrypts cleanly by fetching last night's folder (see step 4 in section D) and confirming `Decrypted and checked`. Delete the decrypted folder afterward.
6. Remove the containers and log the date and result in the ops log:

   ```bash
   docker rm -f drill-src drill-tgt
   ```

## D. Restore production in an emergency

Perform a production restore only after data loss or corruption and explicit owner approval.

1. Put the app in maintenance mode or pause the Vercel project so nobody writes to production during recovery.
2. Create a new, empty Supabase project in Mumbai (`ap-south-1`). Never restore over the damaged project.
3. Apply all migrations and create the storage buckets on the new project:

   ```bash
   DATABASE_URL=<new session pooler URL> \
   SUPABASE_URL=<new URL> \
   SUPABASE_SERVICE_ROLE_KEY=<new service_role key> \
   bun run db:migrate
   ```

4. On a trusted machine, fetch and decrypt the backup folder (for example `complete-backup-2026-12-01T20-30-00-000Z`). This does not touch any database:

   ```bash
   BACKUP_ENCRYPTION_KEY=... \
   BACKUP_STORAGE_URL=... \
   BACKUP_STORAGE_SERVICE_KEY=... \
   BACKUP_BUCKET=complete-backups \
   bun scripts/restore-db.ts --fetch complete-backup-2026-12-01T20-30-00-000Z
   ```

   Confirm the output prints `Decrypted and checked`. The fetched folder is unencrypted on disk; keep the machine locked and delete the folder in step 9.

5. Check **gate G0** (replica mode permission). The restore executes `SET LOCAL session_replication_role = replica` inside its transaction. Use the new project's `postgres` user. If the script fails with `Could not enter replica mode`, ask Supabase support to allow `session_replication_role` for that user.
6. Restore tables, logins, and files into the new project. The script blocks remote hosts unless you explicitly pass the matching allow variables:

   ```bash
   RESTORE_DATABASE_URL=<new session pooler URL> \
   RESTORE_ALLOW_REMOTE_HOST=<exact host, e.g. aws-0-ap-south-1.pooler.supabase.com> \
   RESTORE_STORAGE_URL=https://<new-ref>.supabase.co \
   RESTORE_ALLOW_REMOTE_STORAGE_HOST=<new-ref>.supabase.co \
   RESTORE_STORAGE_SERVICE_KEY=<new service_role key> \
   bun scripts/restore-db.ts backups/complete-backup-2026-12-01T20-30-00-000Z
   ```

   The script checks every checksum before writing, refuses non-empty target databases, and runs database writes in a single transaction. It finishes with `Database restore completed`, login row counts, and `Files restored: N`.

   If the files step fails after `Database restore completed`, do not rerun the full command (the non-empty guard refuses it). Rerun the same command with `--files-only` added after the backup folder path.

7. Verify an admin role exists (see `docs/adr/0005-admin-recovery-and-zero-admin-guardrails.md`). If the script prints `WARNING: user_roles is empty`, do not re-open sign-in yet. Since migration `0115`, `signup_open()` returns `false` and `handle_new_user()` never grants a role. Still grant admin access with `scripts/grant-admin.ts` (see `docs/runbooks/admin-recovery.md`) before opening sign-in.
8. Cut over the application and post-restore configuration:
   - Update `SUPABASE_URL`, the publishable or anon key, and the service role key in Vercel, then redeploy.
   - `RESTORE_EXCLUDED_TABLES = new Set(["cron_secrets", "mfa_backup_codes"])` (`scripts/restore-db.ts:71-74`) excludes two tables from restore.
   - `cron_secrets.token` is not read from environment settings. The restore rotates tokens with random hex via `UPDATE public.cron_secrets SET token = encode(gen_random_bytes(32), 'hex')`. Resync scheduled job secrets and restore `app_base_url` (which the restore deletes from `app_config`). Note that `.github/workflows/cron.yml` triggers 11 jobs when run manually.
   - Users must regenerate MFA backup codes from Two-Step Sign-In after a restore.
   - Existing passwords are preserved, and every user must sign in again. Authenticator apps should continue working, but this has not been verified on a fresh project. If HR or Admin codes fail, follow `docs/runbooks/admin-recovery.md`.
   - Restoring `auth.users` on hosted Supabase requires permission for the `postgres` role to write `auth` tables. If a permission error stops the restore, ask Supabase support. Nothing is committed on failure, so rerunning is safe.
9. Delete the unencrypted backup folder from disk. Update the GitHub backup secrets to point at the new production project, then trigger **Actions** > **Complete Backup** > **Run workflow** once (section A, step 6).

## E. Troubleshoot common errors

| Error message                                                     | Cause                                                                                                                   | Action                                                                     |
| ----------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `BACKUP_ENCRYPTION_KEY is not set` or `must be 32 random bytes`   | Missing or invalid key secret                                                                                           | Copy the base64 key from your password manager into GitHub Secrets         |
| `Refusing to upload: the backup bucket ... is public`             | The backup bucket is set to public                                                                                      | Switch the bucket to private immediately and audit bucket access logs      |
| `Could not decrypt ...: the key is wrong or the file was changed` | Wrong key, corrupted file, or tampering                                                                                 | Try your offline backup copy of the key, then try an earlier backup        |
| `Checksum mismatch`                                               | A file in the decrypted folder changed                                                                                  | Fetch the backup again into a new folder                                   |
| `needs the storage bucket(s) ...`                                 | A required storage bucket is missing in production                                                                      | Run migrations with storage credentials set (section D, step 3)            |
| `... listed files could not be downloaded`                        | Download error, or `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` target a different project than `BACKUP_DATABASE_URL` | Confirm all three secrets belong to the same production project and rerun  |
| `... already exists. Choose a new folder`                         | `--fetch` refuses to overwrite an existing folder                                                                       | Delete the old folder or pass a different output folder                    |
| `Refusing to restore into non-loopback host`                      | Safety guard blocked a remote database host                                                                             | Set `RESTORE_ALLOW_REMOTE_HOST` only when targeting the new, empty project |
| `Refusing to restore over existing data`                          | Target database already contains rows                                                                                   | Use a new, empty project; never restore over live data                     |

## Implementation notes

- Encryption compresses each file and seals it with AES-256-GCM using a random IV and the file path as additional authenticated data (`DCB1 | iv | tag | ciphertext`). `manifest.json.enc` is uploaded last, so a folder without it is incomplete.
- Stored files are named by a hash of their bucket and object name. Object names appear only inside the encrypted manifest; logs print counts only.
- `auth.users`, `auth.identities`, and `auth.mfa_factors` are read in the same snapshot transaction as `public` tables and restored first in replica mode so `handle_new_user()` does not fire. Sessions and refresh tokens are excluded intentionally.
- Unit tests: `bun test tests/unit/backup-restore.test.ts`. Integration coverage check: `tests/integration/real-db-backup-coverage.test.ts` (runs when `DRILL_SOURCE_DB_URL` and `DRILL_TARGET_DB_URL` are set).
