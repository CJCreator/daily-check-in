# Validation Strategy

How work is accepted at task, wave, batch and closure level. All commands are the repository's own (`package.json`), executed by the orchestrator independently of the worker's report. A worker's claim that a check passed is never accepted without the orchestrator's own run.

## 1. Quality gates

| Gate | Command | Applies to | Pass condition |
|---|---|---|---|
| G1 Typecheck | `bun run typecheck` (+ `bun run typecheck:tests` after REM-051) | every task | 0 errors |
| G2 Lint | `bun run lint` | every task | 0 errors; warnings not increased vs baseline (0 after REM-052) |
| G3 Unit | `bun run test:unit` | every task | 0 failures; no new `.skip`/`.only` |
| G4 Coverage | `bun run test:coverage` | tasks touching `src/lib` money/auth modules | gate script passes (90 % lines on the 11 gated modules; extracted `*.server.ts` modules added to the list in REM-046/047/049) |
| G5 Real-DB | `TEST_DATABASE_URL=… bun test tests/integration/apply-migrations.test.ts` on an empty DB, then `bun run test:integration` | every migration task; every server task; every batch checkpoint | replay 7/7; 0 failures; 0 skips when the URL is set |
| G6 Production verification | `psql -f scripts/verify-production.sql` against the replayed DB | migration tasks; checkpoints | 0 FAIL rows |
| G7 Kit guard | `bun test tests/unit/prod-catch-up-script.test.ts` | migration tasks | pass (kit regenerated) |
| G8 Build + budgets | `bun run build && bun run test:budgets` | FE/ARCH/PERF tasks; checkpoints | build ok; budgets pass (known exception for `data-*.js` until REM-053, recorded) |
| G9 Browser | `bunx playwright test tests/e2e tests/a11y --trace off` with the health probe routed (REM-027) | FE tasks; route-wide tasks; checkpoints | 0 failures; axe serious/critical = 0 |
| G10 Dependency audit | `bun audit` | dependency tasks; checkpoints | no high advisory after REM-017/018; count never increases |
| G11 Secret scan | pattern grep over diff and reports (`sb_secret_`, `eyJhbGci`, `SERVICE_ROLE`, demo password constant) | every merge | 0 hits |
| G12 Ownership | diff paths ⊆ `owned_files` | every task | true |

## 2. Per-task acceptance

A task is COMPLETED when: every acceptance criterion in its spec has evidence (test name, command output, screenshot or query result); G1–G3 and G12 pass; the task-specific gates listed in its spec pass; the reviewer agent returned APPROVE; no `new_issues` were fixed inside the task (they are registered separately). Otherwise REVIEW_REQUIRED, BLOCKED or FAILED.

Extraction tasks (REM-019, 046, 047, 049, 050) follow a two-step rule: step one moves code with no behaviour change and all pre-existing tests green; step two applies the fix with new tests. Both steps are reviewed.

## 3. Per-wave checks

After merging a wave into `rem/integration-<batch>`: G1, G2, G3, G12; plus G5 if any migration or server module changed; plus G9 if any route, component or fixture changed. A failing wave check blocks the next wave and triggers the rollback rule (revert the offending task merge, never rewrite history).

## 4. Batch checkpoints

| Checkpoint | Required green set | Additional evidence |
|---|---|---|
| 0 → 1 | n/a (no code) | Decisions D1–D16 recorded; memos REM-002…008 approved; REM-009 dry run |
| 1 → 2 | G1 G2 G3 G4 G5 G6 G7 G8 G9 G11 | DR drill report (REM-010) with matching content hashes; migrations 0099–0101 in replay; `bun install --frozen-lockfile` on a clean runner (REM-023); unit suite green on Bun 1.3.8 and 1.4.x |
| 2 → 3 | All of the above on CI (three jobs, REM-026) | Clean-clone dry run following `docs/GETTING_STARTED.md`; `TEST_DATABASE_URL` mandatory in the DB job verified by forcing a skip and observing failure; heartbeat unit tests |
| 3 → 4 | All gates + G10 | Write-matrix test asserts full grant matrix; catalogue test forbids `has_role('hr_admin')` in policies; extracted modules in the coverage list and ≥ 90 %; lint nets at error level; Playwright after REM-053/054 |
| 4 → 5 | All gates | Migrations 0109–0113 replayed; manual keyboard checklist for Report, Work Hours, Notifications, Approvals signed; CSP enforced without preview breakage |
| 5 → 6 | All gates | Nightly journey green three consecutive nights; alert received from an injected cron failure; docs cross-read by orchestrator; `bun audit` clean at high |
| 6 close | All gates | Closure report; every registry row terminal; `MASTER_FINDINGS.csv` statuses updated |

## 5. Regression sets by area

| Area | Regression set (must stay green when the area is touched) |
|---|---|
| Leave and approvals | `tests/unit/leave-approval.test.ts`, `approval-chain.test.ts`, `wp1-leave-pipeline.test.ts`, `real-db-transition-request`, `real-db-leave-cancellation`, e2e 03–05 |
| Payroll | `payroll.test.ts`, `payroll-run.test.ts`, `payroll-flow-actions.test.ts`, `real-db-payroll-immutable`, `real-db-payroll-lock-scope`, `payroll-overlap-db`, e2e 06 |
| F&F | `fnf.test.ts`, `fnf-finalize-recompute.test.ts`, `real-db-fnf-second-person`, e2e 09 |
| Access control | `permissions-matrix.test.ts`, `no-inline-role-checks.test.ts`, `real-db-read-matrix`, `real-db-write-matrix`, `real-db-function-exposure`, `real-db-column-security`, `phase3-*`, e2e 08 |
| Attendance / sessions | `work-sessions.test.ts`, `timekeeping.test.ts`, `real-db-work-sessions`, e2e 01, 07 |
| Cron | `cron-job.test.ts`, `real-db-scheduled-jobs`, `real-db-scheduled-route-failures` |
| Documents, letters, assets, reimbursements | matching `real-db-*` suites |
| Client shell and navigation | `nav.test.ts`, `policies-nav.test.ts`, `command-palette.test.ts`, e2e 08, 10, a11y suite |

## 6. Security validation (Batch 6 and after any authority or migration task)

- Re-verify each P0/P1 security finding by its original evidence path: DB-02 (sign-up with existing e-mail does not re-link), DB-03 (seed refuses non-local), DB-05 (grant-admin additive), DEP-01 (`bun audit` clean for parser), DB-08 (write matrix), DB-04/SRV-12 (lock refusals), DB-07/09 (hashed tokens, host allow-list).
- Catalogue queries on the replayed DB: all tables RLS-enabled; all SECURITY DEFINER functions with `search_path`; only `signup_open` executable by `anon`; no `USING (true)` write policy.
- Headers check on a local build: HSTS, nosniff, frame-ancestors, enforced CSP (after REM-068).

## 7. Flakiness policy

A failing browser test is re-run once; if it passes, it is tagged `@flaky` with a linked issue and moved to the quarantine project, never deleted or skipped silently. Two quarantined tests block the next batch until one is fixed.

## 8. Evidence retention

Each task branch's final CI run URL (or local command transcript when run by the orchestrator) is recorded in `IMPLEMENTATION_CHECKLIST.md`. Checkpoint runs are recorded in the closure report.
