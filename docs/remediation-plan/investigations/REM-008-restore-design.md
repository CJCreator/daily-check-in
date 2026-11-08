# REM-008: Restore-path design (DB-01, DB-16)

Status: REVIEW_REQUIRED. Decision D4 is provisional (Supabase PITR/pg_dump primary, JSON path secondary). Owner approval of the backup primary is required before REM-010 starts.
Owner of the follow-on fix: REM-010 (scripts/restore-db.ts, scripts/backup-db.ts, scripts/dr-drill.ts, docs/runbooks/backup-restore.md, tests/integration/real-db-backup-coverage.test.ts).
This memo changes no code. Evidence is read from the rem/integration-0 branch, where the audit and remediation docs live. The paths below are repository paths; "0082:60" means drizzle/migrations/0082_payroll_finalized_immutable.sql, line 60.

## 1. Finding verdicts

**DB-01 (P0): confirmed.** A restore from the current tooling aborts on the real data shape.

- Table order puts `assets` (restore-db.ts:34) and `asset_assignments` (:35) before `payroll_runs` (:66) and `payslips` (:68). The first failing table depends on the data.
- The restore writes rows as they are. `firstPassRow` only nulls the deferred foreign-key columns (restore-db.ts:130-136). Status is never deferred. Batches are written with a plain upsert, and any error aborts (restore-db.ts:282-294).
- Assigned assets: `guard_asset_status` refuses an INSERT whose status is `assigned` (0091:110-114). A restored assigned asset aborts the batch.
- Closed assignments: `guard_asset_assignment` refuses any INSERT that already has `returned_on` or `recovered_on` set ("A new assignment starts open", 0091:146-149).
- Finalized payroll: `guard_payslip_finalized` refuses any payslip INSERT into a run with status `finalized` or `published` (0082:119-123).
- The last recorded DR drill predates all of these guards. It ran at migrations 0000-0059 (docs/runbooks/backup-restore.md:86, 2026-09-29).

**DB-16 (P2): partly confirmed.** Each sub-claim checked separately:

- "Backup is not a consistent snapshot": confirmed. Each table is read in its own PostgREST request (backup-db.ts:112-129). The exact-count check (:114-135) is per table and cannot detect writes that land between tables. Nothing in this path uses a single transaction or snapshot.
- "0084 nulls prepared_by/confirmed_by on INSERT": confirmed. 0084:24-26 sets both to NULL on every INSERT, whatever the caller supplies. The restore insert therefore loses the two-person evidence on every settlement.
- "0096 inserts duplicate submitted events": refuted for the general case, residual in a narrow window. `log_reimbursement_submitted` skips rows that are not `pending` or whose `created_at` is more than five minutes old (0096:158-176). A restore of an older claim does not duplicate. A claim restored within five minutes of filing, and the restored backup's own `submitted` event, do produce a duplicate. A drill fixture seeded just before the drill would hit this.
- "dr-drill compares counts only": confirmed. dr-drill.ts:119-126 compares `count(*)` per table and nothing else.
- "service-role path accepts ids": confirmed. When `auth.uid()` is NULL, 0084:40-47 and 0084:67-73 accept client-supplied `prepared_by` and `confirmed_by` as written. This is what makes a faithful restore possible. It is also a forgery surface, which is a residual risk (section 5).

Restore-path behaviour under the replica-mode design was checked against the trigger bodies above. The two-person and asset invariants in the table are written into the restore plan.

## 2. Options

### 2a. Status-deferral (ARCHITECTURE_RECOMMENDATIONS.md:98)

Insert runs as draft, then payslips, then set the status. Insert assets as available, then open assignments, then close them.

- **Payroll: not viable.** Payslips can only go into a draft run (0082:119-123). The draft-to-finalized transition needs an authenticated user with `payroll.run` (0082:50-55) and stamps `prepared_by_user_id = auth.uid()` (0082:60), overwriting the backup's preparer. The finalized-to-published step needs a confirmer different from the preparer (0082:76-78), which a restore cannot supply. Preparer and confirmer evidence are lost or the restore fails.
- **Assets: viable only as a custom replay.** Insert assets as available, insert open assignments (which flips the asset to `assigned`, 0091:213), then close the closed ones by UPDATE. Each close fires `asset_assignment_after_write` (0091:205-247), which changes asset status, writes `fnf_clearances` rows through `sync_asset_clearances` when a settlement is open, and clears `fnf_settlements.prepared_by_user_id`. Every step depends on table order, and the replay must reproduce the backup's final status exactly.
- **F&F: viable under service role.** Insert the settlement as draft (evidence nulled, 0084:24-26), set `prepared_by` in one UPDATE (accepted when `auth.uid()` is NULL, 0084:67-73), then set `status = 'settled'` and `confirmed_by` in a second UPDATE (accepted when the two ids differ, 0084:40-47). The settle path also needs every asset returned first (0091:279-298).
- Status-deferral needs a different replay for each table and cannot be proven by the drill without one. It also depends on `auth.uid()` being NULL, which is an assumption.

### 2b. Replica-mode restore (`SET LOCAL session_replication_role = replica`)

Run the restore inside one transaction on a direct Postgres connection, with user triggers disabled for that transaction only.

- Triggers, including the 0082, 0084, 0091, 0096 and 0097 guards, do not fire. Rows go in exactly as the backup holds them. Preparer and confirmer ids are kept. No duplicate `submitted` events are created.
- Table order still matters for foreign keys, so the existing RESTORE_TABLE_ORDER and the deferred columns stay.
- The transaction makes the restore all-or-nothing. A failure leaves an empty target.
- Trade-off 1: foreign-key checks are also disabled. Orphans can enter silently. Mitigation in section 4 (an orphan check after `SET session_replication_role = origin`).
- Trade-off 2: the setting is superuser-level in PostgreSQL. PostgREST with the service role cannot set it, so REM-010 must replace the supabase-js upsert transport with a direct connection. This repo's own rehearsal uses it as `supabase_admin` (docs/runbooks/backup-restore.md:79).
- Trade-off 3: whether the hosted project's postgres role can set it is unverified in this repo. This is a gate, not an assumption (section 4, G0).

### 2c. Decision

**Replica-mode restore is chosen** for the JSON path, in one transaction over a direct connection. Status-deferral is rejected for payroll, because it cannot keep the two-person evidence (2a). Status-deferral for assets and F&F is only a fallback. It may be used only if G0 fails, and then payroll must be declared non-restorable through the JSON path and PITR becomes the only payroll recovery route.

The same gate applies to D4's primary path. `pg_restore --disable-triggers` needs the same privilege, so the choice of primary does not remove the gate.

## 3. Changes REM-010 must make (design only)

1. Transport: replace the PostgREST upserts and the Phase 3 `update` loop with one direct-connection transaction. Keep the manifest checksum check, which runs first and writes nothing.
2. Run `SET LOCAL session_replication_role = replica` at the start of that transaction and `SET LOCAL session_replication_role = origin` before the post-restore checks.
3. Take the backup as one consistent snapshot: a single `REPEATABLE READ READ ONLY` transaction on a direct connection (or `pg_dump --snapshot`). Stop writes during the backup, or refuse a backup taken during a writing window.
4. Exclude `cron_secrets` from the restore data, or rotate every token after restore before any job runs (restore-db.ts:80 and :100 currently write it back). Blank `app_base_url` (runbook line 61 already tells the operator to check it).
5. Encrypt the backup output before it leaves the machine, and write the drill's temporary directory somewhere other than `os.tmpdir()` (dr-drill.ts:106; see section 5).
6. Update docs/runbooks/backup-restore.md. Remove stale claims: the table count at 0059 (line 21), payout batches and posted journal entries, which migration 0078 dropped (line 45), and the 2026-09-29 drill as current evidence (line 86).

## 4. Drill plan (0098 schema)

### Gate G0 (before any data is touched)

On a throwaway local Postgres only, run `BEGIN; SET LOCAL session_replication_role = replica; SHOW session_replication_role; ROLLBACK;` as the role the restore will use. On the hosted target, check the same with a read-only probe. If the hosted role cannot set it, stop: the JSON path cannot preserve payroll evidence, and the fallback in 2c applies.

### Environments

- Source and target: throwaway Postgres on the Supabase image (runbook line 76-77 uses `public.ecr.aws/supabase/postgres:17.6.1.064`). Both migrated to **0098** with `tests/integration/apply-migrations.test.ts`. Never a hosted or production database.
- Target empty except for migration-seeded configuration. Auth users created with the same ids as the source, in replica mode, as in runbook line 79.

### Fixture (new; does not exist yet)

`scripts/fixtures/prod-like-seed.sql` is pinned to migration 0059 and seeds no asset or reimbursement rows (its header, lines 1-13). It cannot be reused for 0098. The 0098 fixture must be built by REM-010 and must reach each state through the same triggers the app uses:

- **Finalized payroll run:** insert the run as draft, insert payslips while it is draft, then finalize as an HR user with `payroll.run` (so `auth.uid()` is set and `prepared_by_user_id` is stamped, 0082:60). Record the preparer id.
- **Assigned asset:** create an asset as `available`, assign it to an employee (open assignment, asset becomes `assigned`). Also create one returned asset with a closed assignment, so the closed-row path is exercised.
- **Settled F&F:** the employee must hold no open assets. Prepare as user A (sets `prepared_by`), then settle as user B (sets `confirmed_by`, 0084:58). A settlement inserted directly as settled has its evidence nulled (0084:24-26) and does not qualify.
- **Reimbursement:** one claim filed more than five minutes before the drill, so it does not trigger the 0096 window. Record its `submitted` event count.
- **Audit and secrets:** at least one `audit_logs` row, and a `cron_secrets` row to test exclusion.
- Record all of the above as a source evidence snapshot, kept outside the repository (scratchpad). No personal data goes into the repo or the output.

### Steps

1. Build source and target at 0098, seed the source, freeze writes on the source.
2. Compute the source content hash for every table in ALL_DATABASE_TABLES (method below). Record the evidence snapshot.
3. Take the backup as a single snapshot (section 3, item 3). Verify the manifest checksums.
4. Restore into the target in one replica-mode transaction (section 3, items 1-2), excluding or rotating `cron_secrets`.
5. Run the orphan check (below) with `session_replication_role = origin`. It must return zero rows for every foreign key.
6. Compute the target content hash and compare it table by table with the source.
7. Check the business invariants (below).
8. Run the negative controls (below).

### Content-hash method

Per table, on both source and target, with `SET TIME ZONE 'UTC'` on each connection:

```sql
SELECT count(*) AS n,
       md5(coalesce(string_agg(row_txt, E'\x1e' ORDER BY <pk columns>), '')) AS digest
FROM (
  SELECT <pk columns>,
         concat_ws(E'\x1f', <canon(c1)>, ..., <canon(cn)>) AS row_txt
  FROM public.<table>
) x;
```

- Columns come from `information_schema.columns` in ordinal order. Primary key columns come from `pg_index` with `indisprimary`.
- `canon` for `numeric`: `coalesce(trim_scale(col)::text, E'\\N')`. This fixes the known `2.0` versus `2` difference (runbook line 86).
- `canon` for `timestamp` and `timestamptz`: `coalesce(to_char(col AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US'), E'\\N')`.
- `canon` for all other types: `coalesce(col::text, E'\\N')`. NULL must be a sentinel, because `concat_ws` drops NULLs.
- Output is counts and digests only. The compared pairs are per table and per source/target.
- Declared exceptions: `cron_secrets` compares by name set only (tokens rotate). `app_base_url` is expected to be blank in the target. Everything else must match exactly.
- The backup manifest `sha256` is a file-integrity check and does not replace this.

### Orphan check

For each `pg_constraint` row with `contype = 'f'` in `public`, generate an anti-join from the child table to the parent on the constraint's columns, and count the child rows with no parent. All counts must be zero.

### Business invariants (on the target, after restore)

- Finalized run: status, `prepared_by_user_id` and `confirmed_by_user_id` equal the source values. Payslip count for the run equals the source.
- Assigned asset: status `assigned` and exactly one open assignment, equal to the source. Closed assignment: `returned_on` or `recovered_on` set, equal to the source.
- Settled F&F: status `settled`, `prepared_by_user_id` and `confirmed_by_user_id` equal to the source, and the two ids differ.
- Reimbursement events: count for the claim equals the source (no duplicate `submitted`).
- `audit_logs`: count and digest equal the source.
- Guards are back in force: one forbidden UPDATE on a finalized payslip (a probe in a rolled-back transaction) must still raise.

### Negative controls (the drill must be able to fail)

- **N1:** run the current PostgREST restore against the same fixture. It must fail, at `assets` (:34) or `payslips` (:68), depending on order. If it passes, the fixture is not testing the defect.
- **N2:** change one payslip amount on the target after restore. The digest for that table must change and the drill must fail.
- **N3:** file a claim on the source and run the restore within five minutes. The duplicate `submitted` event must be detected by the event count invariant.

### Pass criteria

All digests match, except the declared exceptions. Orphan counts are zero. All business invariants hold. N1 fails, N2 and N3 are detected. Output contains only counts, digests, and pass or fail lines.

## 5. Risks and residual issues

- **G0 is unverified.** Whether the hosted project's postgres role can set `session_replication_role` is not shown in this repo. If it cannot, the JSON path cannot preserve payroll evidence. The fallback is PITR only, which must be stated to the owner.
- **Forgery surface.** The service-role path accepts client-supplied preparer and confirmer ids (0084:40-47, 67-73). A restore run with service-role credentials can write any two-person evidence. Restrict the restore to an operator role and log it in `audit_logs` (which 0097 makes append-only).
- **Foreign-key checks are disabled in replica mode.** The orphan check in section 4 is required and must not be skipped.
- **Plaintext PII.** `scripts/dr-drill.ts:106` writes the backup into `os.tmpdir()`. The backup contains PII and salary data (runbook lines 92-97). It is removed only in `finally` (dr-drill.ts:141), and a crash leaves it behind.
- **Two-person evidence and the 0096 window** (section 1) are residual risks for any drill that runs soon after seeding.
- **Runbook is stale** in several places (section 3, item 6).
- **Fixture gap.** No 0098 fixture exists. REM-010 must build one (section 4).

## 6. Approval needed

- Owner approval of the backup primary (D4): PITR/pg_dump versus the JSON path. The approval matrix requires this before REM-010.
- Owner confirmation of G0 on the hosted project, through a non-data probe.

## 7. Evidence index

- Table order and restore logic: scripts/restore-db.ts:23-87, 96-114, 121-136, 210-230, 269-294, 322-340.
- Backup logic: scripts/backup-db.ts:15-79, 112-135, 156-167, 188-192.
- Drill logic: scripts/dr-drill.ts:106, 110-126, 141.
- Finalized payroll guard: drizzle/migrations/0082_payroll_finalized_immutable.sql:50-60, 76-78, 91-94, 119-123.
- F&F second-person guard: drizzle/migrations/0084_fnf_second_person.sql:24-26, 40-47, 58, 67-73.
- Asset guards: drizzle/migrations/0091_asset_register.sql:102-134, 136-175, 205-251, 279-298.
- Reimbursement guards and submitted event: drizzle/migrations/0096_reimbursements.sql:113-150, 158-176.
- Audit append-only: drizzle/migrations/0097_audit_logs_append_only.sql:8-29.
- Runbook: docs/runbooks/backup-restore.md:21, 45, 53, 55, 61, 79, 86, 92-97 (from rem/integration-0).
- Architecture: docs/repository-audit/ARCHITECTURE_RECOMMENDATIONS.md:58-59, 96-98, 141 (from rem/integration-0).
- Coverage test: tests/integration/real-db-backup-coverage.test.ts. Table coverage matches the live schema, and the content check is not present yet.
- Fixture: scripts/fixtures/prod-like-seed.sql:1-13, 128-158. Pinned to 0059, no asset rows.
