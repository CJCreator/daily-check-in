# Remediation checkpoints

## Checkpoint 0 → 1 (Batch 0 Investigation & Design)

Recorded by the orchestrator on 2026-11-08, branch `rem/integration-0`.

| Task | Status | Evidence |
|---|---|---|
| REM-001 decision pack | COMPLETED (decisions PROVISIONAL, owner review pending) | HUMAN_APPROVALS_REQUIRED.md, commit 393a138 |
| REM-002 statutory memo | REVIEW_REQUIRED (accepted as design input) | memo merged 761aa03; owner inputs: FY 2026-27 tables (D6), partial-period convention (SRV-10), counsel on ESI and gratuity |
| REM-003 database memo | COMPLETED | merged 1769dfc; owner inputs: Auth settings, hosted catalogue, negative-balance rule |
| REM-004 frontend memo | REVIEW_REQUIRED (accepted as design input) | merged a5176bc; owner inputs: email confirmation, browser matrix, 320px scope |
| REM-005 ledger design | REVIEW_REQUIRED (accepted as design input) | merged a520521; D3 owner confirmation required before REM-045 |
| REM-006 authority map | REVIEW_REQUIRED (accepted as design input) | merged 05ce76a; **open conflict Q1, see below** |
| REM-007 extraction pattern | COMPLETED (reviewer not run; spot-checked by orchestrator) | merged 5e93c25 |
| REM-008 restore design | REVIEW_REQUIRED (accepted as design input) | merged 8ab3d16; G0 hosted-role probe unverified |
| REM-009 role definitions | REVIEW_REQUIRED (D12 provisional) | merged 4276938; branch-naming criterion unmet |
| Pre-flight dry run | COMPLETED | schema returned; admin() count 24 corroborated |

### Open owner questions that gate later batches

1. **Q1 (HIGH, authority):** migration 0082 seeds `payroll.publish` for `admin` in the database (`0082_payroll_finalized_immutable.sql:17-19`). The TypeScript matrix does not grant it (`src/lib/permissions.ts:129-135`), but the publish gate and the DB guard both pass for a pure admin. This contradicts the provisional D1 option (a). Choose: remove the grant under (a) in REM-044 (Batch 3), or record (b). Until decided, treat admin payroll publish as a live authority gap.
2. **D1 storage wording:** "storage extended to admin" is ambiguous (REM-006 Q2).
3. **D3** ledger option A requires owner confirmation (REM-005).
4. **D6** FY 2026-27 statutory figures. Until supplied, FY 2026-27 runs use FY 2025-26 tables (SRV-05, live risk).
5. **D14** infrastructure inputs (human-only).

### Decision

Batch 0 design memos are accepted as design input for Batch 1 where a task does not depend on an open owner question. Tasks that depend on Q1, D3 or D6 are held.

## Batch 1 status (interim, orchestrator)

| Task | Status on rem/integration-0 | Notes |
|---|---|---|
| REM-010 restore (P0) | merged, REVIEW_REQUIRED | Local replica-mode drill passed. Owner: G0 probe on hosted role; D4 approval. |
| REM-012 skip-level payroll lock and balance | merged, REVIEW_REQUIRED | Reject-in-locked-month left open (judgement call). NEW-REM-012-1 (check-then-act), -2 (no leave_rules row skips check). |
| REM-015 break-glass grant | merged, REVIEW_REQUIRED | Refuses every non-active offboarding state (judgement call). Manual local-stack run not done. |
| REM-019 F&F money | merged, REVIEW_REQUIRED | Finance sign-off required. Real-DB draft test not run. Finalize not extracted (audit-coverage test). |
| REM-020 own-balance query | merged, partial | CockpitHome.tsx (restricted) still org-wide. NEW-REM-020-1. |
| REM-021 approvals shortcuts | merged, COMPLETED | Initial focus ring on row 0 remains (NEW-REM-021-1). |
| REM-022 deferred commits | HELD, not merged, REVIEW_REQUIRED | Core criterion unmet; per-user scoping of stored comments missing. |
| REM-014 seed hardening | HELD, not merged, BLOCKED | Owned work done; tests/fixtures/auth-fixtures.ts still hard-codes the old password (NEW-REM-014-1). |
| REM-017 xlsx replacement | HELD, not merged, BLOCKED | exceljs adds 2 moderate advisories (audit 16 -> 17, breaks G10); xlsx still needed for browser parse and restricted exports; lockfile URL form changed vs REM-023. Owner decisions needed. |
| REM-011 / 013 / 016 migrations | running | Migrations 0099, 0100, 0101. |
| REM-024, 025, 023, 009 | merged, COMPLETED | Both pre-existing red unit tests fixed. |
