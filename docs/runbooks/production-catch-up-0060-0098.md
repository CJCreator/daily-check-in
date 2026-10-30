# Runbook: Production catch-up, migrations 0060 to 0098

For the owner. Production was last known to hold migrations 0000-0038 and 0052 (see
`migration-reconciliation.md`). The repository is at 0098. This kit brings production to 0098 in
one all-or-nothing script, after checks that stop it before anything changes if the data would
break a migration.

Files (all in `scripts/`):

| File | What it is |
| --- | --- |
| `prod-preflight.sql` | Read-only report. One table: `check_id, what, result, status, detail`. Status is OK, WARN or BLOCK. |
| `prod-catch-up-0039-0059.sql` | The earlier script. Needed only if the preflight says 0039-0059 are missing. |
| `prod-catch-up-0060-0098.sql` | One transaction that applies 0060-0098, skipping what is already applied. |
| `verify-production.sql` | The existing health check. |
| `build-prod-catch-up.ts` | Generates the two new SQL files from `drizzle/migrations`. Do not edit them by hand. |

## Order of operations

1. **Back up.** Follow `docs/runbooks/backup-restore.md` (platform snapshot in the Supabase dashboard plus
   the logical export). Note the time. Rolling back means restoring this backup.
2. **Run `scripts/prod-preflight.sql`** in the Supabase SQL editor (paste the whole file). It writes nothing; its
   only side effect is helper functions in the session's temporary schema.
3. **Read the table.**
   - Row `A00` gives the schema level and the next step.
   - If `A00` says 0039-0059 are missing (BLOCK), run `scripts/prod-catch-up-0039-0059.sql` once, then run the preflight again.
   - Fix every BLOCK (table below). Read every WARN.
4. **Run `scripts/prod-catch-up-0060-0098.sql`** in the SQL editor, all at once, in a quiet period (about 3 seconds on the
   test database; tables are locked until it commits). Or with psql:
   `psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f scripts/prod-catch-up-0060-0098.sql`.
   Confirm the "destructive operations" prompt (DROP POLICY / DROP TABLE ... IF EXISTS).
   Success is one row reading "Caught up through 0098". On any error nothing is changed; if the editor says a
   transaction is still open, run `ROLLBACK;` once and send back the exact error.
5. **Run the preflight again.** Row `A00` must read "through 0098", every `A00nn` row "applied".
6. **Run `scripts/verify-production.sql`.** No FAIL rows. Note: its A13 check expects the payout and ledger tables to
   exist (it predates 0078); after this catch-up that row reads FAIL by design, and the A-probe list needs updating.
7. **Check cron jobs and the base URL.**
   `select jobname, schedule, active from cron.job order by 1;` expects 10 jobs: alumni-expiry-daily, approval-timeouts-daily,
   document-expiry-daily, leave-accrual-monthly, leave-rollover-annual, offboarding-advance-daily, probation-review-daily,
   purge-stale-bulk-uploads, retention-weekly, work-sessions-hourly.
   `select value from app_config where key = 'app_base_url';` must be the production address, with no trailing slash. Until it
   is set, the jobs run but do nothing (a NOTICE).
8. **Grant admin.** Preflight row B31 warns when nobody holds `admin`. Go-live needs one (`scripts/grant-admin.ts`).
9. Smoke test: sign in as an employee, a team lead, a manager and an HR admin (see `staging-baseline.md`, section 5).

## BLOCK and WARN rows

| Row | Status | Meaning and what to do |
| --- | --- | --- |
| A00, A0039-A0059 not applied | BLOCK | Run `prod-catch-up-0039-0059.sql` first. |
| any A row "partial" | BLOCK | Some objects of a migration exist, some do not. Send the table back. Do not run the catch-up. |
| A row "not applied" with a later migration applied | BLOCK | Applied out of order. Send the table back. |
| B01-B03 | BLOCK | Not a Supabase database, no Storage, or no pg_cron. Enable it, then run again. |
| B04 | WARN | `app_config.app_base_url` is empty. Set it after the catch-up (step 7). |
| B10 | BLOCK | Two work sessions for one employee and day (0079 fails). Merge or delete the extra rows; the example ids are in the detail. |
| B11-B14 | WARN | Rows in the payout and ledger tables. 0078 drops them; the number is the rows lost. Export first if you need them. |
| B15 | WARN | Rows in `demo_requests` (landing page leads). 0088 drops them. |
| B20 | BLOCK | An `offboarding_status` outside the new list (0081). Correct the rows. |
| B21 | WARN | Employees without `join_date`; letters and probation read it. |
| B22 | OK | Employees assigned to Head Office by 0095. Nothing to do. |
| B23 | BLOCK | A location named Head Office with another code (0095). Rename it. |
| B24 | BLOCK | The same all-location holiday date twice (0095). Delete the duplicate. |
| B30, B31 | WARN | No hr_admin / no admin holder. |
| B32 | WARN | A user holds one role twice. |
| B40 | WARN | Finalized payroll runs with no recorded preparer. They stay locked but cannot be published after 0082/0087; re-run payroll for the period, then finalize and publish. |
| B41 | OK | Published runs with no preparer. Already read-only. |
| B50, B51, B53, B54 | WARN | Rows that break a constraint added NOT VALID. The migration succeeds but a later UPDATE of such a row is rejected. Correct them. |
| B52 | BLOCK | `request_kind` outside the list (0086). |
| B60 | WARN | Final approval stages with a timeout; 0077 clears it. |
| B61, B62 | OK | Settled settlements and audit rows become permanently read-only (0084, 0097). |
| B70-B73 | BLOCK | Tables without RLS, policies for anon, anon-executable functions, TRUNCATE rights. The script asserts these at the end and would roll back, so they are checked first. |

The catch-up script runs the same Part B checks at its start and stops on any BLOCK.

## What the script changes that cannot be undone

Everything is undone by restoring the backup; nothing is undone by running anything else. In particular:
the payout and ledger tables and `demo_requests` lose all rows (0078, 0088); `is_admin()`, `accessible_employee_ids()`,
`can_manage_employee(uuid)` are dropped (0075, 0076); the multi-punch key on `work_sessions` and the holiday date key are dropped
(0079, 0095); final-stage approval timeouts are cleared (0077); finalized payroll runs, settled settlements and `audit_logs`
become read-only (0082, 0084, 0087, 0097); browser roles lose write rights on several tables (0065, 0066, 0089, 0098).

Objects dropped by the catch-up, measured between a database at 0060 and one at 0098:

- Tables: `gl_journal_entries`, `gl_journal_lines`, `payout_batches`, `payout_transactions` (and `demo_requests` after 0063 creates it).
- Functions: `can_manage_employee(uuid)`, `is_admin()`, `guard_journal_entry()`, `guard_journal_line()`, `guard_payout_transaction()`,
  `prevent_disbursed_batch_mutation()`, `prevent_disbursed_transaction_mutation()` (and `accessible_employee_ids()` after 0064).
- Constraints and indexes: `company_holidays_date_key`, `work_sessions_employee_date_punch_unique`, and those of the four tables above.
- Policies without a successor of the same name: "chain stages readable by authenticated", "chains readable by authenticated",
  "checkpoints_catalog_read_all", "fnf_settings_read_all", "leave rules readable by all authenticated", "notification templates readable by all
  authenticated", "tax declarations editable by owner or admin", "tax declarations readable by owner or admin", and the payout and ledger policies.

## Re-running and partial states

The script looks at the objects, not at a ledger, and runs only the migrations that are not applied. A run on a fully migrated
database does nothing. It also works from a database that stopped part way (for example at 0060 or 0088). It refuses (changing nothing)
when a migration is partial or out of order; send the error back. One quirk: if production stops exactly at 0087 or 0088 the preflight
reads 0063 and 0088 by the rule "demo_requests is absent and 0087 is visible"; re-running 0088 is harmless (`DROP TABLE IF EXISTS`).
The script tells drizzle's ledger about 0060-0064 only (the journal stops at 0064); a later `drizzle migrate` must not be run
against production without checking `drizzle/migrations/meta/_journal.json`.

## Rollback

Restore the backup from step 1 (Supabase dashboard, Database, Backups, or `scripts/restore-db.ts`). The script itself leaves no half state:
it is one transaction. After a restore, re-run the preflight to see the level.

## Evidence

All on local Docker databases (`public.ecr.aws/supabase/postgres:17.6.1.064`, PostgreSQL 17.6); no hosted database was touched.
Seed: `scripts/fixtures/prod-like-seed.sql`; blockers: `scripts/fixtures/prod-like-blockers.sql`.

- **(a) Production-like database**: migrations 0000-0038, 0052, `prod-catch-up-0039-0059.sql`, then the seed: 8 employees,
  3 teams, 7 role rows (1 hr_admin, 1 manager, 2 team leads), 21 attendance entries, 9 work sessions, 3 leave requests, 7 leave
  balances, 4 holidays, 1 finalized payroll run with 4 payslips (net 230,560), 1 settled F&F, 2 approval chain stages.
- **(b) Preflight before**: 93 rows; level "through 0059" (WARN); 22 pending rows A0060-A0098 plus 0 BLOCK; WARN on B04, B31, B40 (1 finalized run
  without a preparer), B60 (1 final stage with a timeout). With the blockers fixture (rolled back): BLOCK B10 (1 duplicated day), B24 (1 duplicated
  holiday), WARN B11-B14 (1, 4, 1, 2 rows to be dropped) and B50. The catch-up on that data stopped with
  "Preflight: this data would make a migration fail", counts and schema level unchanged. At the bare 0038+0052 state the preflight says A00 BLOCK
  "run prod-catch-up-0039-0059.sql first" and the catch-up refuses with the same message.
- **(c) Catch-up**: one transaction, 39 migrations applied (all of 0060-0098), about 2 seconds; postflight passed. Preflight after: 60 of 60 A rows
  applied, "through 0098". Seeded rows unchanged (21 / 9 / 3 / 7 / 4 / 4 / 1 / 8), finalized run still `finalized` with net 230,560, `employees.location_id`
  filled for all 8 employees (Head Office), tables locations, assets, asset_assignments, retention_policies (11 rows), permissions (33) and
  role_permissions (69) present, `demo_requests` and the payout tables gone, 10 cron jobs. `can()` as hr_admin: payroll.publish true; as employee: false and
  1 employee visible; as manager: attendance.correct for a team member true.
- **(d) Schema comparison** with `pg_dump --schema-only --no-owner` (public and storage, tables, columns, constraints, indexes, functions, triggers,
  policies and grants): the migrated prod-like database against a fresh replay of 0000-0098 differs in 0 lines after removing carriage returns and the random
  `\restrict` token. Carriage returns: the 0039-0059 script is line-feed only while the older migration files use CRLF, so function bodies from those
  files differ in line endings only. Reference data (permissions, role_permissions, retention_policies, letter and onboarding templates, reimbursement categories,
  document types, locations, cron_secrets, attendance codes, cron jobs, enum labels) is identical; the only data difference is the seeded approval chain.
- **(e) Second run**: 39 migrations skipped, 0 applied; md5 of the schema dump and of the data dump identical before and after; catalog oids unchanged.
- **(f) Partial databases**: a database at 0000-0060 (seeded, with a drizzle tracker table) took the script: 38 applied, 1 skipped, 5 tracker rows, schema diff against
  fresh replay 0 lines. A database at 0000-0088 took the last 10 (29 skipped), schema diff 0 lines. The out-of-order and partial refusals were exercised
  (one 0061 policy removed: "0061 is only partly applied"; 0079 undone: "0079 is not applied although 0098 is").
- **Marker check**: after each migration 0039-0059 (from the 0038+0052 state) and 0061-0098 (from 0060), Part A reported exactly the applied set, no partial, nothing early.
- **Unit test** `tests/unit/prod-catch-up-script.test.ts`: 12 pass; eslint on the generator and the test: clean.
- **Not run**: nothing against a hosted Supabase project (the SQL editor's behaviour with a 330 KB paste and its destructive-operation prompt is untested;
  use psql if the editor struggles). The first script's tracker rows were not exercised; the new tracker rows were (5 rows).
