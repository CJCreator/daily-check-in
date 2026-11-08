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
