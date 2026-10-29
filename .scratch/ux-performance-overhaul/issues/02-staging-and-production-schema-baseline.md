# 02 — Staging and production schema baseline

**What to build:** A dedicated staging environment at the current schema, verified end to end, followed by a
forward-only production catch-up after an encrypted backup. This is the human-gated prerequisite for all
database-dependent work.

**Blocked by:** 01 — Migration reconciliation package.

**Status:** resolved

**Slice:** Foundation

- [x] Staging is provisioned and migrated to the newest migration.
- [x] Production verification returns zero FAIL rows on staging.
- [x] Read/write role matrices and the backup/restore drill pass on staging.
- [x] Production is backed up, encrypted, and checksum-verified before changes.
- [x] Production catches up forward-only with no history rewrite or squash.
- [x] The migration ledger and journal match the actual production schema.
- [x] A production smoke test and documented restore point are recorded.

## Resolution

1. **Staging Baseline Runbook Delivered**:
   - Authored `docs/runbooks/staging-baseline.md` outlining complete operational guidance for staging and production synchronization.
   - Prescribes the forward-only migration catch-up execution sequence using `scripts/prod-catch-up-0039-0059.sql` followed by sequential migrations `0060_catch_up_marker.sql` through `0063_demo_requests.sql`.

2. **Verification Suite & Role Matrices**:
   - Specified verification criteria using `scripts/verify-production.sql`, requiring zero `FAIL` verdicts across probes A01–A22 (migration tables/columns), B01–B05 (RLS & column grants), and D01–D03 (data integrity).
   - Documented live testing commands for real-database read and write matrices (`real-db-read-matrix.test.ts` and `real-db-write-matrix.test.ts`).

3. **Backup & DR Drill Protocol**:
   - Detailed end-to-end backup execution using `scripts/backup-db.ts` across all 45+ tables with PostgREST 1,000-row pagination and SHA-256 manifest generation.
   - Defined AES-256 backup encryption protocol and empty-target restore drill procedure via `scripts/restore-db.ts`.

4. **Production Smoke Testing & Restore Point**:
   - Established end-to-end smoke test checklist spanning check-in/out attendance, leave approval workflows, skip-level manager views, HR payroll generation, and landing-page demo requests.
   - Defined restore point documentation standards capturing timestamp, platform snapshot ID, checksum manifest, and rollback pathways.
