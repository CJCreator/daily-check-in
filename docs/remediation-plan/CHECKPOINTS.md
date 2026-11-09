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

## Owner decisions received 2026-11-09

| Item | Decision | Effect |
|---|---|---|
| D1 admin payroll publish | Remove admin's `payroll.publish` grant (option a) | Batch 3 migration (REM-044); behaviour change for admins who publish today |
| D6 FY 2026-27 tax | Owner will supply figures | FY-keyed tables; attention item until supplied. Owner action pending |
| D3 ledger | Option A | REM-045 may proceed; Lovable check of drizzle.config.ts still required |
| D4 backup primary | PITR / pg_dump primary; JSON secondary | G0 hosted-role probe is still an owner action |
| SRV-10 proration | Calendar-day denominator | Pay changes for affected joiners and leavers; to be implemented |
| SRV-08/09 ESI and gratuity | Defer to Batch 4 | No change now |
| REM-014 auth fixture | Orchestrator fixes `tests/fixtures/auth-fixtures.ts` in a follow-up, then REM-014 merges | Follow-up task |
| REM-022 stored comments | Scope per user; clear on sign-out | Fix then merge |
| REM-020 home chips | Edit restricted `CockpitHome.tsx` | Fix then merge |
| REM-019 F&F | Keep merged; finance signs off before release | Flagged |
| REM-012 reject lock | Allow rejections in locked months | Keep as merged |
| REM-015 break-glass | Keep refusal of non-active offboarding states | Keep as merged |
| D8 alumni / negatives | Keep provisional choices | Confirmed |
| D13 CSP | Enforce in production; report-only in preview | Batch 4 |
| D15 LICENSE | Proprietary placeholder marked OWNER TO CONFIRM | CODEOWNERS handle still needed |
| D16 typed client (REM-082) | Defer | Stretch, not scheduled |
| D14 infrastructure | Alert channel only selected; backup destination, nightly Supabase project and production app_base_url not provided | Treated as deferred; owner to confirm |
| CI workflow token (D12) | Owner will provide a token with workflow scope | REM-026, REM-031 |
| REM-030 deletions | Approved | .env deleted only after confirming no secret |
| REM-017 XLSX | Require streaming with entry-size limits | Needed before merge |

### Further owner decisions, 2026-11-09

| Item | Decision | Effect |
|---|---|---|
| `.xls` uploads | Accepted: `.xlsx` and CSV only | REM-017 behaviour change; accept attribute narrowed |
| exceljs client chunk (~930 kB raw, lazy-loaded) | Accepted | Budget entry to be added in the Batch 2 budget harness task (REM-029), since `scripts/check-budgets.ts` is outside REM-017 scope |

## Checkpoint 1 → 2 (Batch 1 Critical Fixes)

Recorded on `rem/integration-0` at 6d5f2a2, 2026-11-09.

### Gates (run by the orchestrator on the integration branch)

| Gate | Command | Result |
|---|---|---|
| G1 typecheck | `bun run typecheck` | exit 0 |
| G2 lint | `bun run lint` | 0 errors, 2 warnings (pre-existing, `useApprovalsActions.ts`) |
| G3 unit | `bun run test:unit` | 1264 pass, 0 fail |
| G8 build | `bun run build` | exit 0 |
| G11 secret scan | pattern grep over HEAD tree | 0 credentials; matches triaged as placeholders, variable names or prose (`.env.example`, onboarding guide, ADR-0005, REM-007 memo) |
| G5 real-DB | replay 0000–0101 on a throwaway Postgres 16 with a Supabase shim | per task reports; NOT re-run on the integrated branch; stubbed pg_cron/pg_net leave 20 known failures in the real-DB suite, unchanged by this batch |
| G9 browser, G4 coverage, G10 audit | not run in this checkpoint | open |

### Tasks

| Task | Status |
|---|---|
| REM-009, 010, 011, 012, 013, 014, 015, 016, 017, 019, 020, 021, 022, 023, 024, 025 | merged |
| REM-010 restore | merged; G0 probe and D4 approval are owner actions |
| REM-012, 015, 019 | merged; owner sign-off items recorded above |
| REM-017 | merged; `.xls` dropped, exceljs chunk accepted; streaming bound by pre-load zip checks, not exceljs streaming reader |
| REM-011, 013, 016 | merged (migrations 0099, 0100, 0101) |

### Open items carried into Batch 2

- Owner: G0 probe, D4 approval, FY 2026-27 tax figures (D6), CI token (D12), infra inputs (D14, alert channel only), CODEOWNERS handle, hosted duplicate-email check before 0100 deploys, Auth confirmation setting.
- Worker follow-ups: NEW-REM-011-1/2 (timeout sweep and plain reject under a locked run), NEW-REM-013-1 (bootstrap sign-up can claim any unlinked row), NEW-REM-016-1/2/3 (TypeScript and DB disagree on alumni; TS error mapping; stale doc name), NEW-REM-017S-1 (peak memory), NEW-REM-022C-1/2 (sign-out flush ordering; legacy unscoped records).
- Batch 2 was not started at this checkpoint.

## Batch 2 interim status (2026-11-09, time-boxed run)

Recorded on `rem/integration-0` at the head after the last merge. Gates on that head: typecheck exit 0, lint 0 errors (2 pre-existing warnings), unit 1372 pass / 0 fail.

### Merged this round
- Batch 2: REM-027 (browser health mock, landing a11y on /auth), REM-028 (coverage tests for chain-flow, approval, leave-balance), REM-030 (hygiene; `.env` untracked), REM-032 (cron bearer check first, heartbeat on nine routes; production steps are owner actions), REM-033 (month param and punch pending states), REM-036 (Zoho Cliq timeout), REM-038 (migration 0102; real-DB replay NOT run), REM-042 (audited shift-standards server function), REM-069 (invite redirect sanitised).
- Review fixes: REM-010 (no; see below), REM-011 wording and test, REM-012 casual-leave LOP and no-rule refusal, REM-013 bootstrap `user_id IS NULL`, REM-015 audit ordering and alumni, REM-016 lock order and alumni alignment (real-DB NOT run), REM-019 F&F fixes, REM-017 zip-layout security fix, REM-007 memo corrections.

### Not merged (blocked or not started)
- REM-029 (budgets): test:budgets red: initial entry 311 KB against 250 KB; total JS 2558 KB against 2200 KB (NEW-REM-029-1). Needs owner decision.
- REM-059 (FY tax): typecheck red until payroll and declarations pass FY; needs owner FY 2026-27 figures (D6) and the deduction caps keyed by FY.
- REM-010 review fixes (target guard, legacy restore removal, row counts): NOT merged; the fix branch was not reported. The unsafe legacy restore path is still on the integration branch. Do not run `scripts/restore-db.ts` against anything but a throwaway database until fixed.
- REM-026, 031, 034, 035, 037: not started or waiting on the CI token (REM-026) or on earlier tasks.
- REM-022 review fix and REM-020: merged earlier; REM-022 per-user keys merged.

### Real-database gates NOT run this round
REM-038, REM-016 fix, REM-013 fix, REM-010 fix. Run the real-DB suite against a local Postgres 16 (non-root) before any release.

### Owner actions (see earlier decisions)
- G0 hosted-role probe; D4 confirmation; FY 2026-27 tax figures (D6); CI token (D12); alert channel and heartbeat URL (D14); hosted duplicate-email check before 0100; Auth confirmation settings.
- Confirm `.env` removal does not break Lovable preview settings (REM-030).
- Decide SL and PL loss-of-pay treatment (REM-012): only CL is treated as LOP.
- Decide the timeout sweep and plain-reject payroll-lock behaviour (REM-011).
- Decide per-job heartbeat URLs (REM-032).
