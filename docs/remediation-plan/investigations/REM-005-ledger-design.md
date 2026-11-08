# REM-005 — Migration ledger and numbering design

Status: design for review. Findings: DB-10, DB-31, DB-15.
Decision basis: D3 in `docs/remediation-plan/HUMAN_APPROVALS_REQUIRED.md` (PROVISIONAL, option A).
Scope: documentation only. No file under `src/`, `drizzle/`, `scripts/` or `tests/` was changed.

Evidence paths are relative to the repository root. `file:line` refers to the committed files on this branch unless marked otherwise.

## 1. Current state (evidence)

| Fact | Evidence |
|---|---|
| SQL files run from `0000` to `0098`: 99 files, one per number | `drizzle/migrations/` (ls); `scripts/build-prod-catch-up.ts:61-65` requires exactly one file per number |
| Journal lists 65 entries, `idx` 0 to 64, last tag `0064_set_based_rls` | `drizzle/migrations/meta/_journal.json:457`; 65 `"tag"` entries |
| 34 SQL files (0065 to 0098) have no journal entry | 99 SQL files minus 65 journal entries; `_journal.json:457` ends at 0064 |
| Snapshots exist for only 24 numbers; the newest is `0060_snapshot.json` | `drizzle/migrations/meta/` (ls) |
| `drizzle.config.ts` points `drizzle-kit` at a blank schema and an output directory, and reads a production URL | `drizzle.config.ts:5` (schema), `:6` (out), `:8` (`LOVABLE_DB_MIGRATION_URL`) |
| `drizzle/schema.ts` is one comment line: "auto-generated and intentionally left blank" | `drizzle/schema.ts:1` |
| `drizzle-kit` is a devDependency, with no `db:*` script in `package.json` | `package.json:98`; `package.json` scripts block (no drizzle script) |
| Production catch-up kit 0060-0098 is generated, and its tracker rows are read from the journal | `scripts/build-prod-catch-up.ts:102-109` (`journalWhen` reads `_journal.json`), `:111-125` (`trackerRows`) |
| The generator and the test are hard-wired to 0060-0098 and to markers from 0039 | `scripts/build-prod-catch-up.ts:17-20`; `tests/unit/prod-catch-up-script.test.ts:14-18` (imports `build`) |
| Preflight markers cover only 0039 to 0098; there are no markers for 0012 to 0038 | `scripts/prod-catch-up/markers.sql:8` (first marker, 0039); `grep` of marker numbers yields 39 to 98 |
| The 0039-0059 kit says it is "generated", but no generator exists in `scripts/` or `tests/` | `scripts/prod-catch-up-0039-0059.sql:4-5`; no `build-*` script for it in `scripts/*.ts` |
| CI has no migration replay job | `.github/workflows/ci.yml` contains no reference to migrations |

Architecture context: `docs/repository-audit/ARCHITECTURE_RECOMMENDATIONS.md` §2.5 (two ledgers) and §3.5 (Option A recommended: remove drizzle-kit, schema, journal and snapshots; SQL files plus generated kits are the ledger; "apply-migrations replay in CI is the proof"). The CI replay in §3.5 does not exist yet (see section 8).

## 2. Findings this design addresses

- **DB-10 (P2).** `drizzle-kit push` against the blank schema would compute "drop everything". The journal stops at 0064. `src/integrations/supabase/types.ts:3081` still lists `is_admin` (dropped by 0075, per `scripts/prod-catch-up/catch-up.tpl.sql:48`), and `transition_request` is absent from that file. Option A removes the tool that can do the destructive push.
- **DB-15 (P2).** Duplicate `CREATE TABLE IF NOT EXISTS` with different shapes:
  - `cron_job_runs`: 0012 has `created_at` and no `finished_at` (`0012_operational_readiness.sql:64-74`); 0014 has `finished_at` and no `created_at` (`0014_restore_statutory_holidays_leave_balances_cron.sql:68-77`).
  - `leave_balances`: 0012 uses `numeric(5,2)` (`0012:86-96`); 0014 uses unconstrained `numeric` (`0014:49-58`).
  - `company_holidays`: 0012 (`:38-46`) and 0014 (`:33-40`) match on the columns shown; both declare `date ... UNIQUE`.
  - 0029 records that 0027, 0028 and 0030 were "journalled but never reached the database" (`0029_audit_logs_perf_indexes_pii_column_grants.sql:1,15`). A file's presence is therefore not evidence that it was applied.
- **DB-31 (P3).** The kit's tracker and its single transaction depend on the journal (`catch-up.tpl.sql:72-75`, `:162-184`). Enum `ADD VALUE` is inside the same transaction as later code (`0073_app_role_admin.sql:6`, run in the kit range).

## 3. Decision: drizzle-kit (D3)

Adopt option A as the design basis, pending owner review of D3.

- Ledger = the SQL files in `drizzle/migrations/` (one file per number, never edited after first merge), plus the generated catch-up kits, plus the markers in `scripts/prod-catch-up/markers.sql`.
- Remove: `drizzle.config.ts`, `drizzle/schema.ts`, `drizzle/migrations/meta/` (journal and snapshots), and the `drizzle-kit` devDependency (`package.json:98`). Lockfile regeneration is covered by D10.
- Keep the directory path `drizzle/migrations/`. Moving it would touch the builder, the test, the runbooks and `AUDIT-LEDGER.md`, with no benefit in this batch.
- Keep `drizzle.__drizzle_migrations` in production. Dropping it is a table drop, which HUMAN_APPROVALS_REQUIRED section C forbids without a new approval.
- Do not delete `drizzle-orm` here. Whether the app uses it is outside this decision.

Why not option B (journal all 99): it would need 34 backfilled journal entries with timestamps, and snapshots for every migration. Snapshots cannot be produced from the current blank schema, so B would need a schema source that does not exist today.

Blocking check before deletion (owner action, not agent work): `LOVABLE_DB_MIGRATION_URL` is read by `drizzle.config.ts:8`, `scripts/seed-company.ts:2480` and `:3454`. Before removing the drizzle config, confirm that no Lovable-side runner reads `drizzle.config.ts`, `_journal.json` or the `drizzle/` path. AGENTS.md requires that the connected branch stays working, so this check comes first.

## 4. Numbering

- Next free number: **0099**. Highest existing file: 0098.
- Reserved numbers: **0099 to 0114**, from HUMAN_APPROVALS_REQUIRED section C (16 rows). The table in section C is the source of truth for titles and destructive flags.
  - Spec inconsistency: REM-005's acceptance criterion says "reserving 0099-0110". Section C and D11 reserve through 0114, and 0111-0114 belong to REM-064, REM-067, REM-070 and REM-071. This design uses 0099-0114. The orchestrator should correct the acceptance text.
- Rules:
  1. A number is consumed only by a file. A reserved number with no file is "reserved", not "missing". A file for a number must match its section C row (title in the file header comment).
  2. Numbers are never reused, renumbered or filled in retrospectively. Existing gaps (0012-0013 journal mismatch, the 0027/0028/0030 history) stay as they are.
  3. A new migration must be exactly the next free number, or a number reserved for it in section C. The next-number check is a unit test (below).
  4. An applied migration file is never edited. A fix is a new migration with the next number. Test: keep a sha256 manifest of `drizzle/migrations/*.sql`, committed under `scripts/prod-catch-up/`, and fail when a file's hash changes without a new number.

## 5. Kit structure

The current builder produces one kit for 0060-0098, with the range hard-coded (`build-prod-catch-up.ts:17-18`). Proposed:

- Kits are defined as a list of `{ file, first, last, tracker }` entries in the builder, not as constants. Each kit covers one contiguous range.
- The 0060-0098 kit stays byte-identical to what is committed now, so the existing test contract holds. Its tracker rows keep reading the journal, as a legacy input (see section 6).
- New migrations go into a new kit per batch (for example `scripts/prod-catch-up-0099-0106.sql`). Kits are not edited after they have been run anywhere.
- **Transaction boundary.** 0113 (REM-070) uses `CREATE INDEX CONCURRENTLY`, which cannot run in a transaction (`0113` content per section C). It must be its own kit with no `BEGIN`/`COMMIT` wrapper, and it runs last. The builder needs a `transactional: false` option for that kit.
- **Enum rule.** `ALTER TYPE ... ADD VALUE` (PostgreSQL) cannot be followed by a use of the new label in the same transaction. Rule: a migration that adds an enum value goes in a kit of its own, and a later kit uses it. A unit test scans each kit for `ADD VALUE` and fails if a later statement in the same kit uses the new literal or cast. This is the test DB-31 asks for, generalised.

## 6. Tracker and journal

- Tracker rows come from the journal (`build-prod-catch-up.ts:111-125`). Once `_journal.json` is deleted, `journalWhen` throws (`:102-109`).
- Change for option A: the builder reads the journal only for the legacy 0060-0098 kit, which is committed as a file and never rebuilt against a missing journal. A test then fails if the committed journal-based text no longer matches.
- Simpler alternative (recommended): freeze the tracker rows for 0060-0064 as a constant in the builder with a comment, and remove the journal read entirely. The committed 0060-0098 kit text is unchanged because its rows are the same.
- New kits do not write tracker rows. Their history is in the SQL files and the markers. The tracker is informational (`catch-up.tpl.sql:162-165`), so this loses nothing.

## 7. Procedure for each migration (0099-0114)

1. **Reserve.** Check that the next number equals the section C row. Record the decision (D11) for the migration before writing it.
2. **Write the SQL** in `drizzle/migrations/NNNN_<name>.sql`. Idempotent where the statement allows (`IF NOT EXISTS`, `DROP POLICY IF EXISTS`). Header comment names the reserved task, for example REM-011.
3. **Markers.** Add one marker row per object to `scripts/prod-catch-up/markers.sql`. For any object that duplicates an earlier definition, match on shape from the catalog (`format_type(atttypid, atttypmod)`, column presence), not on existence only. Example: `leave_balances.accrued_days` as `numeric(5,2)` versus `numeric`.
4. **Data checks.** If the migration can fail on data, add a BLOCK row to `scripts/prod-catch-up/checks.sql`, with a preflight message.
5. **Replay test** on a throwaway PostgreSQL 16 database (never production, never hosted):
   - a. Build the baseline at 0098 from the committed files, with Supabase-like stubs (`auth` schema, `anon`, `authenticated`, `service_role`, optional `pg_cron`). The stub set is not yet defined in the repo; see section 8.
   - b. Run the new kit once. Expect a single success notice per migration.
   - c. Run the new kit again. Expect "already applied" for every migration and no change (compare a schema dump before and after).
   - d. Run postflight. Expect every marker "applied".
   - e. Repeat (b) on a database at 0098 that is partly migrated, to check the partial-state refusal.
6. **Regenerate** with `bun scripts/build-prod-catch-up.ts` once the builder knows the new kit. Commit the fragments, the generated kit and the changed test expectations together.
7. **Run** `bun test tests/unit/prod-catch-up-script.test.ts` and the new kit tests.
8. **Review.** Orchestrator review per the REM-005 validation line.

Replay evidence is required for each migration before its kit is committed. This branch did not run a replay (section 9).

## 8. Markers for 0012 to 0038 (DB-15)

- Change `FIRST_REPORTED_MIGRATION` from 39 to 12 (`build-prod-catch-up.ts:20`). The preflight then reports rows from 0012. The test "reports one row per migration from 0039" (`tests/unit/prod-catch-up-script.test.ts:114`) changes to match.
- Markers should use catalog shape, not existence. Working set:
  - `cron_job_runs`: `column created_at` present means the 0012 shape; `column finished_at` present means the 0014 shape. Both can be present only if one shape was altered later.
  - `leave_balances`: `format_type` of `accrued_days` is `numeric(5,2)` (0012) or `numeric` (0014).
  - `company_holidays`: `date` unique index present in both; a marker for the column set only.
  - 0027, 0028 and 0030: markers for the objects they create, because 0029 says they never reached the database.
- **Which shape is live is a production fact.** It must be read from a read-only catalog query (`pg_attribute`, `format_type`) on production, by the owner or an authorised operator, before the marker values are committed. An agent cannot decide this from the files.
- Superseded markers: where 0014 replaces an object 0012 created, set `superseded_by` (per the markers header, `markers.sql:1-5`) so that the live state counts as applied.

## 9. Verification performed in this task

- Read the spec, AGENTS.md, CONTEXT.md, MASTER_FINDINGS rows DB-10, DB-15 and DB-31, D3, D11, section C, ARCHITECTURE_RECOMMENDATIONS §2.5 and §3.5 (from `rem/integration-0`, because these files are not on this branch).
- Read the builder, the kit template, the markers, the 0039-0059 kit header, the 0012/0014/0029/0068/0073/0082/0098 migrations, `drizzle.config.ts`, `package.json` and the unit test imports.
- **Not executed:** a Postgres replay. A throwaway cluster was attempted with local Postgres 16 binaries. `initdb` refused to run as root, and a re-run as the `postgres` user failed on directory permissions in the scratch directory. No replay result is claimed. The enum question below is therefore inferred from the PostgreSQL restriction on newly added enum values, not observed.

Enum-use check by reading (not run):
- 0098 calls `revoke_role_guarded(_user_id uuid, _role public.app_role)` and compares `_role = 'admin'` and `ur.role = 'admin'` (`0098_revoke_role_guarded_and_shift_write.sql:22, 43, 57`). Both are `app_role` comparisons with a literal that is a new value added by 0073.
- Creating the function does not run the comparison; calling it inside the same kit transaction would. The kit does not call it. Postflight (`catch-up.tpl.sql:141-160`) and the checks (`checks.sql`) were not checked for calls to `revoke_role_guarded`, so this is not proven.
- 0082 inserts `'admin'` into `role_permissions.role_key`, which is `text` (`0068_permissions_catalogue.sql:27-28`), so it is not an enum use.

## 10. Remaining risks and open items

1. **Owner approval of D3** (PROVISIONAL). Nothing in section 3 should be executed before it is recorded.
2. **Lovable dependency** on `drizzle.config.ts`, the journal path, or `LOVABLE_DB_MIGRATION_URL` (section 3). Unverified.
3. **Replay baseline** (section 7 step 5a) needs Supabase-like stubs that the repo does not define. Without them, the replay cannot run in CI either.
4. **Live shape of duplicated tables** (section 8) is unknown from the repo.
5. **Destructive surface of 0106** (REM-045). `VALIDATE CONSTRAINT` fails on invalid rows, which needs a preflight BLOCK row first.
6. **0113 non-transactional kit** needs builder support that does not exist yet.
7. **Enum-use inside one transaction** (section 9). Should be tested by replay, and by the unit test in section 5, before any new `ADD VALUE` migration.
8. **0039-0059 kit has no generator** (section 1). It is hand-maintained despite its header, and only 0060-0098 is under test (`prod-catch-up-script.test.ts`). The next kit must not repeat this.
9. **Generated types drift** (DB-10). `src/integrations/supabase/types.ts` is not regenerated by any task in this design. Its regeneration with a diff check in CI belongs to a separate task; it is not part of this ledger.
10. **Acceptance criterion** says 0099-0110; section C reserves 0099-0114 (section 4).

## 11. Acceptance check against the spec

| Criterion | Status |
|---|---|
| Numbering table reserving 0099-0110 | Reserved 0099-0114, per section C and D11. The criterion's "0110" is inconsistent with section C; flagged (section 4). |
| Procedure: write SQL -> replay test -> regenerate kit -> commit kit | Section 7. Replay not executed in this task (section 9). |
| Decision on drizzle-kit recorded | Section 3: option A adopted as the design basis, pending owner review of D3. |

## 12. Dependencies

- REM-001 (decisions recorded in HUMAN_APPROVALS_REQUIRED).
- REM-045 (executes the ledger decision: removal, markers 0012-0038, `VALIDATE CONSTRAINT` migration).
- REM-011, REM-013, REM-016, REM-038, REM-041, REM-044, REM-048, REM-049, REM-060, REM-062, REM-064, REM-067, REM-070, REM-071 (the reserved migrations).
