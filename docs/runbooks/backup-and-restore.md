# Backup and restore

This runbook covers the **Complete Backup**: a nightly copy of everything needed to bring the system back on its own.

- **Tables**: every table, read as one consistent copy.
- **Logins**: every sign-in account with its password, plus authenticator-app setups.
- **Files**: every stored file. That means payslips (`payslips`), employee documents and letters (`employee-documents`), the company logo (`branding`), and any other bucket.

The Complete Backup holds PAN, bank details and salaries. Every file is locked (encrypted) before it leaves GitHub, and it goes only to a **private** bucket.

> **Lost key = lost backups.** Nobody can open a backup without `BACKUP_ENCRYPTION_KEY`, not even us. Keep a second copy of the key offline, outside GitHub, such as in a password manager that two people can reach.

The files involved:

| What                        | Where                                                                 |
| --------------------------- | --------------------------------------------------------------------- |
| Nightly job                 | `.github/workflows/backup.yml` (02:00 IST every night, and on demand) |
| Backup script               | `scripts/backup-db.ts`                                                |
| Restore script              | `scripts/restore-db.ts`                                               |
| Test-restore (drill) script | `scripts/dr-drill.ts`                                                 |

---

## A. One-time setup (about 30 minutes)

1. **Create a home for the backups.** Make a separate Supabase project just for backups, in the **Mumbai (ap-south-1)** region, so the data stays in India. Name it something like `daily-check-in-backups`. A separate project means a problem with production cannot also delete its backups.
2. In that project, open **Storage** and create a bucket named `complete-backups`. Leave **Public bucket switched OFF.** The nightly job checks this and refuses to upload to a public bucket.
3. **Make the encryption key.** On any computer with a terminal, run `openssl rand -base64 32`. The result is your `BACKUP_ENCRYPTION_KEY`.
   - Save it in your password manager now.
   - Never paste it in chat, email or a file in the code.
4. **Find the production database address.** In the production Supabase project, go to **Connect → Session pooler** and copy the connection string (port `5432`), with the database password filled in.
   - GitHub's machines can't reach the "Direct connection" address.
   - The "Transaction pooler" (port `6543`) breaks the one-consistent-copy rule, so don't use it.
5. **Add the secrets in GitHub.** Go to the repository → **Settings → Secrets and variables → Actions → New repository secret** and add these seven:

   | Secret name                  | What to paste                                        |
   | ---------------------------- | ---------------------------------------------------- |
   | `BACKUP_DATABASE_URL`        | the session pooler string from step 4                |
   | `SUPABASE_URL`               | production project URL (`https://<ref>.supabase.co`) |
   | `SUPABASE_SERVICE_ROLE_KEY`  | production **service_role** key                      |
   | `BACKUP_ENCRYPTION_KEY`      | the key from step 3                                  |
   | `BACKUP_STORAGE_URL`         | backup project URL (from step 1)                     |
   | `BACKUP_STORAGE_SERVICE_KEY` | backup project **service_role** key                  |
   | `BACKUP_BUCKET`              | `complete-backups`                                   |

6. **Run it once by hand.** Go to **Actions → Complete Backup → Run workflow**. In 5 to 15 minutes it should go green.
7. **Check the result.** The last lines of the log list tables, logins and files with counts, then `SUCCESS: … uploaded as complete-backup-<date-time>`. In the backup project's bucket you'll see a folder with that name, full of `.enc` files. These are the locked files.

If the job ever fails, GitHub emails the repository owner. A red run means **no backup that night**, so fix it the same day. Usually a secret has changed, for example after a password reset.

---

## B. Weekly check (2 minutes)

1. Open **Actions → Complete Backup**. The last seven runs should all be green.
2. Open the newest run and check that the counts look sensible: files go up over time, never suddenly down to zero.
3. If a line says `(N deleted while the backup ran)`, that's fine: someone deleted a file during the backup. If more than a handful of files (over 1%) can't be downloaded, the job fails on purpose rather than pretending the night went well.

**Old backups** are not deleted automatically. Once a month, delete folders older than 90 days from the backup bucket, but always keep the first backup of each month for a year. Deleting a backup can't be undone, so double-check the date first.

---

## C. Quarterly test restore (the drill)

CONTEXT.md says the Complete Backup is "proven by a test restore each quarter". The drill does that on a developer's computer, using throwaway local databases only. **It refuses to run against anything except this computer** (`localhost`, `127.0.0.1` or `::1`), so it can never touch production.

What the drill does, end to end:

1. It copies the tables, logins and the file list from a local source database.
2. It copies the files: from a local Storage API if one is given, otherwise from built-in sample files, one per bucket.
3. It locks every file with a fresh random key and puts them in a folder, exactly as the nightly job uploads them. Then it unlocks them again and checks every checksum.
4. It restores everything into a second, empty local database, logins included.
5. It compares every table and every login table row by row. When the logins match, every account kept its password.

Steps for the developer:

1. Start two throwaway Supabase-flavoured databases, a source and a target. Use the same image as `tests/README.md` ("Real-Postgres tests"):
   ```
   docker run -d --name drill-src -e POSTGRES_PASSWORD=postgres -p 54331:5432 supabase/postgres:17.6.1.178
   docker run -d --name drill-tgt -e POSTGRES_PASSWORD=postgres -p 54332:5432 supabase/postgres:17.6.1.178
   ```
2. Replay every migration onto each one, the same way the tests do. This also adds the storage tables a bare image lacks (`tests/fixtures/storage-schema-shim.sql`):
   ```
   TEST_DATABASE_URL=postgresql://supabase_admin:postgres@127.0.0.1:54331/postgres bun test tests/integration/apply-migrations.test.ts
   TEST_DATABASE_URL=postgresql://supabase_admin:postgres@127.0.0.1:54332/postgres bun test tests/integration/apply-migrations.test.ts
   ```
   Use the `supabase_admin` user: the drill writes sign-in accounts (`auth.users`), and on this image the `postgres` user may not.
3. Run the drill:
   ```
   DRILL_SOURCE_DB_URL=postgresql://supabase_admin:postgres@127.0.0.1:54331/postgres \
   DRILL_TARGET_DB_URL=postgresql://supabase_admin:postgres@127.0.0.1:54332/postgres \
   DRILL_SEED_FIXTURE=1 bun scripts/dr-drill.ts
   ```
   With a local Supabase stack running (`supabase start`), also set `DRILL_STORAGE_URL=http://127.0.0.1:54321` and `DRILL_STORAGE_SERVICE_KEY=<local service key>` to back up real local files.
4. It passes when the last line says `[drill] PASSED`. The line above it gives the number of logins compared and files verified.
5. **Also prove the real backup opens.** Fetch last night's backup (step D4 below) to a laptop and check that it says `Decrypted and checked`. Then delete the folder.
6. Remove the two containers (`docker rm -f drill-src drill-tgt`). Write the date and the result in the ops log.

---

## D. Emergency: restoring production

Do this only when production data is lost or damaged and the owner has said yes. Restoring writes to every table.

1. **Stop the damage.** Put the app in maintenance mode, or pause the Vercel project, so nobody writes to a half-restored system.
2. **Create a new, empty Supabase project** in Mumbai. Restore into a fresh project, never over the damaged one.
3. **Apply all migrations** to the new project:
   `DATABASE_URL=<new project's session pooler string> SUPABASE_URL=<new URL> SUPABASE_SERVICE_ROLE_KEY=<new key> bun run db:migrate`.
   This also creates the three buckets.
4. **Fetch and unlock the backup** on a trusted laptop. This touches no database. Find the folder name in the backup bucket, for example `complete-backup-2026-12-01T20-30-00-000Z`.
   ```
   BACKUP_ENCRYPTION_KEY=... BACKUP_STORAGE_URL=... BACKUP_STORAGE_SERVICE_KEY=... BACKUP_BUCKET=complete-backups \
   bun scripts/restore-db.ts --fetch complete-backup-2026-12-01T20-30-00-000Z
   ```
   It prints `Decrypted and checked` and the folder it wrote. **That folder is not encrypted.** Keep the laptop locked, and delete the folder at step 9.
5. **Check gate G0.** The restore switches off triggers for its own transaction (`session_replication_role = replica`), so the database user must be allowed to do that. On Supabase, use the `postgres` user of the new project. If you see `Could not enter replica mode`, ask Supabase support to allow it for that user.
6. **Restore tables, logins and files** into the new project. The restore only writes to this computer unless you name the remote host on purpose:
   ```
   RESTORE_DATABASE_URL=<new project's session pooler string> \
   RESTORE_ALLOW_REMOTE_HOST=<exact host from that string, e.g. aws-0-ap-south-1.pooler.supabase.com> \
   RESTORE_STORAGE_URL=https://<new-ref>.supabase.co \
   RESTORE_ALLOW_REMOTE_STORAGE_HOST=<new-ref>.supabase.co \
   RESTORE_STORAGE_SERVICE_KEY=<new project's service_role key> \
   bun scripts/restore-db.ts backups/complete-backup-2026-12-01T20-30-00-000Z
   ```
   - It checks every checksum before writing anything.
   - It refuses a database that already holds data.
   - It does everything in one go: if anything fails, nothing is kept.
   - It ends with `Database restore completed`, the number of login rows and `Files restored: N`.
7. **Check that someone can still run the system** (ADR 0005). If the script prints `WARNING: user_roles is empty`, **do not open sign-in yet**: the next person to sign up would become the administrator. Grant admin first with `scripts/grant-admin.ts` (see `docs/runbooks/admin-recovery.md`).
8. **Switch the app over.** In Vercel, point `SUPABASE_URL`, the anon key and the service key at the new project, then redeploy.
   - Cron secrets are not backed up; they are re-created from the environment settings after a restore.
   - The restore gives the scheduled jobs fresh secrets and blanks `app_base_url`. Set `app_base_url` again, and update the cron secrets in Vercel and GitHub.
   - Everyone keeps their password and must sign in again. Authenticator apps should keep working too, but this is not yet proven on a new project. If HR or Admin codes are refused, follow `docs/runbooks/admin-recovery.md`.
   - Restoring the logins on hosted Supabase needs the `postgres` user to be allowed to write the sign-in tables (`auth.users`). If the restore stops with a permission error on `auth`, ask Supabase support. Nothing will have been kept, so it is safe to run again.
   - If the files step fails after `Database restore completed`, don't rerun the whole command: the database now has data, so it would be refused. Run the same command again with `--files-only` added after the folder name. That puts the files back and leaves the database alone.
9. **Clean up.** Delete the unlocked folder from the laptop. Update the GitHub backup secrets to the new production project, then run the Complete Backup once by hand (section A, step 6).

---

## E. If something goes wrong

| Message                                                         | What it means                                                                                                                          | What to do                                                                                 |
| --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `BACKUP_ENCRYPTION_KEY is not set` / `must be 32 random bytes`  | The key secret is missing or mistyped                                                                                                  | Paste the key from your password manager again                                             |
| `Refusing to upload: the backup bucket … is public`             | Someone made the backup bucket public                                                                                                  | Make it private in Supabase Storage at once. Then check the bucket's access logs           |
| `Could not decrypt …: the key is wrong or the file was changed` | Wrong key, or a backup file was damaged or tampered with                                                                               | Try the offline copy of the key, then try an older backup                                  |
| `Checksum mismatch`                                             | A file in the unlocked folder was changed                                                                                              | Fetch again into a new folder                                                              |
| `needs the storage bucket(s) …`                                 | A required bucket is missing in production                                                                                             | Run the migrations with the storage keys set (section D, step 3)                           |
| `… listed files could not be downloaded`                        | The file download is failing, or `SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY` belong to a different project than `BACKUP_DATABASE_URL` | Check that all three secrets come from the same production project, then run the job again |
| `… already exists. Choose a new folder`                         | `--fetch` won't write into an existing folder                                                                                          | Delete the old unlocked folder, or give a new folder name                                  |
| `Refusing to restore into non-loopback host`                    | Safety catch: the restore points at a remote database                                                                                  | Set `RESTORE_ALLOW_REMOTE_HOST` only if this really is the new, empty project              |
| `Refusing to restore over existing data`                        | The target already has data                                                                                                            | Use a fresh, empty project. Never restore over live data                                   |

## Notes for developers

- Encryption: each file is compressed, then sealed with AES-256-GCM. A random IV is used per file, and the file's path is bound in as additional data. The format is `DCB1 | iv | tag | ciphertext`. The manifest is uploaded last, so a folder without `manifest.json.enc` is an unfinished backup.
- Stored files are named by a hash of their bucket and object name inside the backup. Object names appear only inside the encrypted manifest. Logs show counts only.
- Logins: `auth.users`, `auth.identities` and `auth.mfa_factors` come from the same snapshot transaction as the tables. They are restored first, in replica mode, so the sign-up trigger (`handle_new_user`) does not fire. Sessions and refresh tokens are left out on purpose.
- Tests: `bun test tests/unit/backup-restore.test.ts`. The real-database drill test is in `tests/integration/real-db-backup-coverage.test.ts`. It runs when `DRILL_SOURCE_DB_URL` and `DRILL_TARGET_DB_URL` are set.
