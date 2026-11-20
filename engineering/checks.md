# Quality checks

> **Generated from evidence records** in `engineering/.ai-eos/evidence/`. Do not edit by hand. The file is
> write-protected, and rows exist only for commands `aieos check run` actually executed (PASS/FAIL from
> the real exit code) or verdicts `aieos check record` registered with a reason
> (SKIPPED / NOT APPLICABLE / BLOCKED).

## Latest verdict per check

<!-- ai-eos:begin summary -->
| Check | Name | Category | Mandatory | Requirements | Latest verdict | Evidence | At |
|---|---|---|---|---|---|---|---|
| CHK-BE-001-UNIT | seed data and upsert unit tests | unit | yes | REQ-004, REQ-005, REQ-029 | PASS | EV-0008 | 2026-10-31T05:59:55.293Z |
| CHK-BE-002-INT | browser column grant integration test | integration | yes | REQ-029 | PASS | EV-0019 | 2026-11-01T08:25:11.758Z |
| CHK-BE-004-INT | admin permissions integration test | integration | yes | REQ-029, REQ-013, REQ-015, REQ-016 | PASS | EV-0020 | 2026-11-01T08:25:16.564Z |
| CHK-BE-004-UNIT | permission matrix tests | unit | yes | REQ-029, REQ-013, REQ-015, REQ-016 | PASS | EV-0023 | 2026-11-01T08:25:50.424Z |
| CHK-BE-005-UNIT | HR stage escalation tests | unit | yes | REQ-029, REQ-014 | PASS | EV-0007 | 2026-10-31T05:59:53.019Z |
| CHK-BE-006-INT | no-bootstrap integration test | integration | yes | REQ-029, REQ-008 | PASS | EV-0022 | 2026-11-01T08:25:24.187Z |
| CHK-BE-006-UNIT | auth route no-signup test | unit | yes | REQ-029, REQ-008 | PASS | EV-0021 | 2026-11-01T08:25:18.720Z |
| CHK-BE-007-UNIT | phase 6 seed data tests | unit | yes | REQ-029, REQ-009, REQ-012 | PASS | EV-0016 | 2026-10-31T12:08:57.234Z |
| CHK-FE-001-UNIT | personal leave balance tests | unit | yes | REQ-029, REQ-009 | PASS | EV-0011 | 2026-10-31T06:47:39.387Z |
| CHK-FE-002-UNIT | navigation registry and shell tests | unit | yes | REQ-029, REQ-013, REQ-016, REQ-017, REQ-020 | NOT RUN | — | — |
| CHK-FE-003-UNIT | team bulk-mark tests | unit | yes | REQ-029, REQ-010, REQ-024 | PASS | EV-0012 | 2026-10-31T06:47:45.854Z |
| CHK-FE-004-UNIT | people table logic tests | unit | yes | REQ-029, REQ-012 | PASS | EV-0013 | 2026-10-31T09:39:45.445Z |
| CHK-NODE-BUILD | production build | build | yes | — | PASS | EV-0005 | 2026-10-30T17:04:37.389Z |
| CHK-NODE-LINT | eslint | lint | yes | — | PASS | EV-0001 | 2026-10-30T17:01:48.220Z |
| CHK-NODE-TYPECHECK | tsc --noEmit | typecheck | yes | — | PASS | EV-0002 | 2026-10-30T17:03:08.163Z |
| CHK-NODE-UNIT | unit tests | unit | yes | — | PASS | EV-0004 | 2026-10-30T17:03:46.428Z |
| CHK-QA-001-REBUILD | rebuild local stack and schema preflight | integration | yes | REQ-003, REQ-004, REQ-005 | PASS | EV-0010 | 2026-10-31T06:02:16.558Z |
| CHK-QA-001-UNIT | local-env guard unit tests | unit | yes | REQ-003, REQ-004, REQ-005 | PASS | EV-0009 | 2026-10-31T05:59:57.352Z |
| CHK-QA-002-SEED-TWICE | clean stack, seed twice, preflight | integration | yes | REQ-002, REQ-003, REQ-005, REQ-006, REQ-007, REQ-028, REQ-029 | NOT RUN | — | — |
| CHK-QA-002-SMOKE | seeded smoke suite | e2e | yes | REQ-002, REQ-003, REQ-005, REQ-006, REQ-007, REQ-028, REQ-029 | NOT RUN | — | — |
| CHK-QA-002-UNIT | seeded harness conventions test | unit | yes | REQ-002, REQ-003, REQ-005, REQ-006, REQ-007, REQ-028, REQ-029 | NOT RUN | — | — |
| CHK-QA-003-E2E | auth and permission seeded suites | e2e | yes | REQ-008, REQ-017 | NOT RUN | — | — |
| CHK-QA-004-E2E | employee and team lead seeded suites | e2e | yes | REQ-009, REQ-010, REQ-024 | NOT RUN | — | — |
| CHK-QA-005-E2E | manager and approval-chain seeded suites | e2e | yes | REQ-011, REQ-014, REQ-006, REQ-024 | NOT RUN | — | — |
| CHK-QA-006-E2E | HR and payroll seeded suites | e2e | yes | REQ-012, REQ-015, REQ-024 | NOT RUN | — | — |
| CHK-QA-007-E2E | admin and lifecycle seeded suites | e2e | yes | REQ-013, REQ-016 | NOT RUN | — | — |
| CHK-QA-008-E2E | UI-quality seeded suites | e2e | yes | REQ-018, REQ-019, REQ-020, REQ-021, REQ-022, REQ-023 | NOT RUN | — | — |
| CHK-QA-009-FULL | full seeded suite | e2e | yes | REQ-025, REQ-026, REQ-027, REQ-029 | NOT RUN | — | — |
| CHK-QA-009-UNIT | coverage matrix and issue file checks | unit | yes | REQ-025, REQ-026, REQ-027, REQ-029 | NOT RUN | — | — |
| CHK-SECRETS | secret scan (advisory: scanner cannot exclude gitignored .output/ and .claude/worktrees/; developer decision 2026-10-30) | security | no | — | FAIL | EV-0003 | 2026-10-30T17:03:18.421Z |
<!-- ai-eos:end summary -->

## Execution history

<!-- ai-eos:begin history -->
| Evidence | Requirement IDs | Test | Command | Status | Actual result | Evidence location | Failure details | Timestamp |
|---|---|---|---|---|---|---|---|---|
| EV-0001 | — | CHK-NODE-LINT — eslint | `bun run lint` | PASS | exit code 0; ✖ 2 problems (0 errors, 2 warnings) · $ eslint . | engineering/.ai-eos/evidence/logs/EV-0001.log | — | 2026-10-30T17:01:48.220Z |
| EV-0002 | — | CHK-NODE-TYPECHECK — tsc --noEmit | `bun run typecheck` | PASS | exit code 0; $ tsc --noEmit | engineering/.ai-eos/evidence/logs/EV-0002.log | — | 2026-10-30T17:03:08.163Z |
| EV-0003 | — | CHK-SECRETS — secret scan | `node C:/Users/HP/.claude/plugins/cache/ai-eos-marketplace/ai-eos/1.0.0/scripts/aieos.mjs scan secrets --fail-on-findings` | FAIL | exit code 1;   [medium] generic-secret-assignment tests/unit/security.test.mjs:253 lova…(38 chars) ·   [high] committed-env-file .env tracked by git | engineering/.ai-eos/evidence/logs/EV-0003.log | test.ts:51 plat…(15 chars)   [medium] generic-secret-assignment tests/unit/security.test.mjs:253 lova…(38 chars)   [high] committed-env-file .env tracked by git | 2026-10-30T17:03:18.421Z |
| EV-0004 | — | CHK-NODE-UNIT — unit tests | `bun run test:unit` | PASS | exit code 0;  5325 expect() calls · Ran 1157 tests across 112 files. [21.99s] | engineering/.ai-eos/evidence/logs/EV-0004.log | — | 2026-10-30T17:03:46.428Z |
| EV-0005 | — | CHK-NODE-BUILD — production build | `bun run build` | PASS | exit code 0; See https://rolldown.rs/reference/InputOptions.checks#plugintimings for more details. · [warn] `inlineDynamicImports` option is ignored because the `codeSplitting` option is specified. | engineering/.ai-eos/evidence/logs/EV-0005.log | — | 2026-10-30T17:04:37.389Z |
| EV-0006 | REQ-029, REQ-014 | CHK-BE-005-UNIT — HR stage escalation tests | `bun test tests/unit/chain-flow-hr-escalation.test.ts tests/unit/approval-notifications.test.ts` | PASS | exit code 0;  34 expect() calls · Ran 15 tests across 2 files. [1.73s] | engineering/.ai-eos/evidence/logs/EV-0006.log | — | 2026-10-31T04:04:18.422Z |
| EV-0007 | REQ-029, REQ-014 | CHK-BE-005-UNIT — HR stage escalation tests | `bun test tests/unit/chain-flow-hr-escalation.test.ts tests/unit/approval-notifications.test.ts` | PASS | exit code 0;  34 expect() calls · Ran 15 tests across 2 files. [343.00ms] | engineering/.ai-eos/evidence/logs/EV-0007.log | — | 2026-10-31T05:59:53.019Z |
| EV-0008 | REQ-004, REQ-005, REQ-029 | CHK-BE-001-UNIT — seed data and upsert unit tests | `bun test tests/unit/seed-company.test.ts` | PASS | exit code 0;  383 expect() calls · Ran 21 tests across 1 file. [700.00ms] | engineering/.ai-eos/evidence/logs/EV-0008.log | — | 2026-10-31T05:59:55.293Z |
| EV-0009 | REQ-003, REQ-004, REQ-005 | CHK-QA-001-UNIT — local-env guard unit tests | `bun test tests/unit/e2e-local-env.test.ts` | PASS | exit code 0;  113 expect() calls · Ran 28 tests across 1 file. [326.00ms] | engineering/.ai-eos/evidence/logs/EV-0009.log | — | 2026-10-31T05:59:57.352Z |
| EV-0010 | REQ-003, REQ-004, REQ-005 | CHK-QA-001-REBUILD — rebuild local stack and schema preflight | `bun run e2e:rebuild && bun run e2e:preflight --schema-only` | PASS | exit code 0; We recommend updating regularly for new features and bug fixes: https://supabase.com/docs/guides/cli/getting-started#updating-the-supabase-cli · $ bun --no-env-file scripts/e2e/preflight.ts --schema-only | engineering/.ai-eos/evidence/logs/EV-0010.log | — | 2026-10-31T06:02:16.558Z |
| EV-0011 | REQ-029, REQ-009 | CHK-FE-001-UNIT — personal leave balance tests | `bun test tests/unit/personal-leave-balances.test.ts tests/unit/leave-balance-summary.test.ts` | PASS | exit code 0;  38 expect() calls · Ran 27 tests across 2 files. [1.75s] | engineering/.ai-eos/evidence/logs/EV-0011.log | — | 2026-10-31T06:47:39.387Z |
| EV-0012 | REQ-029, REQ-010, REQ-024 | CHK-FE-003-UNIT — team bulk-mark tests | `bun test tests/unit/team-bulk-mark.test.ts tests/unit/home-team.test.ts` | PASS | exit code 0;  51 expect() calls · Ran 19 tests across 2 files. [1002.00ms] | engineering/.ai-eos/evidence/logs/EV-0012.log | — | 2026-10-31T06:47:45.854Z |
| EV-0013 | REQ-029, REQ-012 | CHK-FE-004-UNIT — people table logic tests | `bun test tests/unit/employees-table.test.ts` | PASS | exit code 0;  81 expect() calls · Ran 41 tests across 1 file. [952.00ms] | engineering/.ai-eos/evidence/logs/EV-0013.log | — | 2026-10-31T09:39:45.445Z |
| EV-0014 | REQ-029, REQ-013, REQ-015, REQ-016 | CHK-BE-004-UNIT — permission matrix tests | `bun test tests/unit/permissions-matrix.test.ts tests/unit/permissions-admin.test.ts` | FAIL | exit code 1;  92 expect() calls · Ran 21 tests across 2 files. [14.61s] | engineering/.ai-eos/evidence/logs/EV-0014.log |  migration equals ROLE_PERMISSIONS [11625.00ms]   ^ this test timed out after 5000ms.   20 pass  1 fail  92 expect() calls Ran 21 tests across 2 files. [14.61s] | 2026-10-31T12:08:36.840Z |
| EV-0015 | REQ-029, REQ-008 | CHK-BE-006-UNIT — auth route no-signup test | `bun test tests/unit/auth-no-signup.test.ts` | PASS | exit code 0;  17 expect() calls · Ran 4 tests across 1 file. [9.86s] | engineering/.ai-eos/evidence/logs/EV-0015.log | — | 2026-10-31T12:08:53.474Z |
| EV-0016 | REQ-029, REQ-009, REQ-012 | CHK-BE-007-UNIT — phase 6 seed data tests | `bun test tests/unit/seed-phase6-data.test.ts` | PASS | exit code 0;  1104 expect() calls · Ran 47 tests across 1 file. [1128.00ms] | engineering/.ai-eos/evidence/logs/EV-0016.log | — | 2026-10-31T12:08:57.234Z |
| EV-0017 | REQ-029, REQ-013, REQ-015, REQ-016 | CHK-BE-004-UNIT — permission matrix tests | `bun test tests/unit/permissions-matrix.test.ts tests/unit/permissions-admin.test.ts` | PASS | exit code 0;  92 expect() calls · Ran 21 tests across 2 files. [600.00ms] | engineering/.ai-eos/evidence/logs/EV-0017.log | — | 2026-10-31T12:11:05.224Z |
| EV-0018 | REQ-029, REQ-013, REQ-015, REQ-016 | CHK-BE-004-UNIT — permission matrix tests | `bun test tests/unit/permissions-matrix.test.ts tests/unit/permissions-admin.test.ts` | PASS | exit code 0;  92 expect() calls · Ran 21 tests across 2 files. [4.15s] | engineering/.ai-eos/evidence/logs/EV-0018.log | — | 2026-11-01T08:16:09.070Z |
| EV-0019 | REQ-029 | CHK-BE-002-INT — browser column grant integration test | `bun run e2e:migrate && bun run e2e:with-local-env bun --no-env-file test tests/integration/real-db-browser-column-grants.test.ts` | PASS | exit code 0;  29 expect() calls · Ran 24 tests across 1 file. [13.79s] | engineering/.ai-eos/evidence/logs/EV-0019.log | — | 2026-11-01T08:25:11.758Z |
| EV-0020 | REQ-029, REQ-013, REQ-015, REQ-016 | CHK-BE-004-INT — admin permissions integration test | `bun run e2e:migrate && bun run e2e:with-local-env bun --no-env-file test tests/integration/real-db-admin-permissions.test.ts` | PASS | exit code 0;  14 expect() calls · Ran 4 tests across 1 file. [976.00ms] | engineering/.ai-eos/evidence/logs/EV-0020.log | — | 2026-11-01T08:25:16.564Z |
| EV-0021 | REQ-029, REQ-008 | CHK-BE-006-UNIT — auth route no-signup test | `bun test tests/unit/auth-no-signup.test.ts` | PASS | exit code 0;  17 expect() calls · Ran 4 tests across 1 file. [730.00ms] | engineering/.ai-eos/evidence/logs/EV-0021.log | — | 2026-11-01T08:25:18.720Z |
| EV-0022 | REQ-029, REQ-008 | CHK-BE-006-INT — no-bootstrap integration test | `bun run e2e:migrate && bun run e2e:with-local-env bun --no-env-file test tests/integration/real-db-no-signup-bootstrap.test.ts tests/integration/real-db-signup-closed.test.ts` | PASS | exit code 0;  16 expect() calls · Ran 7 tests across 2 files. [1392.00ms] | engineering/.ai-eos/evidence/logs/EV-0022.log | — | 2026-11-01T08:25:24.187Z |
| EV-0023 | REQ-029, REQ-013, REQ-015, REQ-016 | CHK-BE-004-UNIT — permission matrix tests | `bun test tests/unit/permissions-matrix.test.ts tests/unit/permissions-admin.test.ts` | PASS | exit code 0;  92 expect() calls · Ran 21 tests across 2 files. [294.00ms] | engineering/.ai-eos/evidence/logs/EV-0023.log | — | 2026-11-01T08:25:50.424Z |
<!-- ai-eos:end history -->
