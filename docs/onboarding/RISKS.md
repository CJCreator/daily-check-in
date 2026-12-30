# Risks and surprises

This reference tracks active technical and operational risks at commit `5357788` (2026-12-30).
The **Leave** column marks whether the risk affects adding or changing a leave type.

## Health check snapshot

No full test or build suite was re-run for this documentation refresh at `5357788`.
The counts below distinguish verified repository checks from checks not re-run.

| Check                                                                                  | Status at `5357788`                                                                                  |
| -------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Static file counts, migration inventory, line references, code scans                   | Verified directly against commit `5357788`                                                           |
| `bun run typecheck`, `bun run typecheck:tests`, `bun run lint`, `bun run build`        | Not re-run in this documentation refresh                                                             |
| `bun run test:unit`, `bun run test:budgets`, `bun run test:coverage`                   | Not re-run in this documentation refresh                                                             |
| `bun run test:integration`, `bun run test:perf`                                        | Not re-run in this documentation refresh (run in CI job `database-tests`)                            |
| `bun run test:e2e`, `bun run test:a11y`, `bun run test:quality`, `bun run test:visual` | Not re-run in this documentation refresh (`e2e-chromium` and `mobile` run in CI job `browser-tests`) |

For the last recorded full local run at `1fb19ab` (2026-12-09), see git history.

## High

| #   | Risk                                                                                                                                                                            | Evidence                                                                                                          | Impact                                                                                                                                             | Leave |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ----- |
| 1   | Editing an applied migration replays it in production. The runner hashes file contents, not filenames.                                                                          | `scripts/migrate-supabase.ts:86-93`                                                                               | Editing an applied migration re-runs SQL against live payroll data. Always fix forward with a new migration.                                       | Yes   |
| 3   | Server functions bypass row-level security. There are 26 `admin()` definitions across `src/**/*.functions.ts` plus the shared `admin()` in `src/lib/server-utils.server.ts:21`. | `src/lib/data-request.functions.ts:73,107-108`, `src/lib/authz.server.ts:29,61`                                   | One missing `requirePermission` or `requireOrgPermission` call exposes or changes another user's data. Check permissions before calling `admin()`. | Yes   |
| 4   | Employees with no balance row for a leave code fall back to `rule.cl_monthly_allowance` in payroll. Monthly accrual runs only when `monthly_allowance > 0`.                     | `src/lib/payroll-inputs.server.ts:133-137`, `src/lib/payroll.ts:1363-1372`, `src/lib/leave-balance.server.ts:906` | Direct attendance marking or quota-only rules can borrow Casual Leave allowance. Load opening balances when adding a leave type.                   | Yes   |
| 5   | Leave submission is not atomic. Inserts run sequentially, and partial failures rely on compensating deletes.                                                                    | `src/lib/approvals.functions.ts:578-589`                                                                          | If a compensating delete fails, orphaned request or attendance rows remain.                                                                        | Yes   |

## Medium

| #   | Risk                                                                                                                                                                                                                                                                                  | Evidence                                                                   | Impact                                                                                                             | Leave |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ | ----- |
| 6   | Only `CL` converts overdrawn leave into loss of pay from a hardcoded set.                                                                                                                                                                                                             | `src/lib/leave-approval.server.ts:162`                                     | Other leave types are refused at zero balance unless code changes move this setting into `leave_rules`.            | Yes   |
| 7   | Payslips and exports sum all `leave_deduction` codes under `"Casual Leave"`.                                                                                                                                                                                                          | `src/lib/payroll.ts:628,1611,1740`                                         | New paid leave types display under Casual Leave on payslips and exports.                                           | Yes   |
| 8   | Hardcoded leave lists remain despite the data-driven design.                                                                                                                                                                                                                          | `src/lib/worktime.ts:908`, `src/lib/hr-reports.ts:448`                     | New leave types are omitted from timekeeping leave totals and absence reports.                                     | Yes   |
| 9   | Migration numbers `0065` through `0082` are duplicated (17 skipped by name, `0077` re-ordered after `0095`), and `0119`, `0150`, `0151`, and `0155` are missing.                                                                                                                      | `scripts/migrate-supabase.ts:19-63`                                        | Sorting filenames alone gives the wrong order. Next migration number is `0157`.                                    | Yes   |
| 10  | Integration tests skip silently without `TEST_DATABASE_URL` locally. CI runs `database-tests` and `browser-tests` (`--project=e2e-chromium --project=mobile`), while `test:coverage`, `test:visual`, and `quarantine` run locally only.                                               | `tests/integration/skip-guard.ts:8-13`, `.github/workflows/ci.yml:52-100`  | Local checks can pass while breaking a database rule or browser spec.                                              | Yes   |
| 11  | Production runtime uses beta `nitro 3.0.260603-beta`. TanStack Start is pinned at `1.168.60`.                                                                                                                                                                                         | `package.json:61,90`                                                       | Upgrades can change Vercel bundling. Test them on a separate branch with a preview deploy.                         | No    |
| 12  | Several major dependency upgrades are deferred (`zod` 3, TypeScript 5.8, `lucide-react`, ESLint 9).                                                                                                                                                                                   | `package.json`                                                             | Plan each upgrade separately rather than mixing it into feature work.                                              | No    |
| 13  | Owner decisions live outside git in `.swarm/notes.md` (ignored by git), including escalation timing, half-day cleanup, and EPF ceiling rules.                                                                                                                                         | `.swarm/.gitignore`                                                        | New contributors and agents cannot read those decisions in the repository. Move active decisions into `docs/adr/`. | No    |
| 14  | Large core modules remain hard to review: `src/lib/payroll.server.ts` (3,220 lines), `src/lib/approvals.functions.ts` (2,876), `src/lib/fnf.server.ts` (2,262), `src/lib/employee.functions.ts` (2,043), `src/lib/payroll.ts` (1,794), and `src/lib/leave-balance.server.ts` (1,711). | File line counts                                                           | Moving code out of these files also risks breaking source-scan tests.                                              | Yes   |
| 15  | 104 unit test files read source files as text (`readFileSync` or `readFile(`).                                                                                                                                                                                                        | `tests/unit/half-day-balance.test.ts`, `tests/unit/audit-coverage.test.ts` | Refactors that move code can fail tests even when behavior does not change.                                        | Yes   |

## Low

| #   | Risk                                                                                                                                 | Evidence                                                                  |
| --- | ------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------- |
| 16  | Content Security Policy runs in report-only mode and allows `'unsafe-inline'`.                                                       | `src/server.ts:95-97,105`                                                 |
| 17  | If `CRON_SECRET` is unset, cron routes fall back to per-job database token lookups. Keep `CRON_SECRET` set in Vercel.                | `src/lib/cron-job.server.ts:287`                                          |
| 18  | `postgres` is listed as a dev dependency even though `db:migrate:prod` requires it. A production-only install cannot run migrations. | `package.json:91`, `scripts/migrate-supabase.ts:16`                       |
| 19  | Duplicate INR and IST date formatters exist across payroll helpers and shared formatting helpers.                                    | `src/features/payroll/helpers.ts:234,247`, `src/lib/format.ts:48,102,127` |
| 20  | Two error-toast patterns coexist: `toastError(` (52 files) and `toast.error(` (22 files).                                            | `src/lib/friendly-error.ts:86`                                            |
| 22  | `skills-lock.json` and `.kilo/kilo.jsonc` reference tooling no longer used in the repo.                                              | `skills-lock.json`                                                        |
| 23  | Secure document links expire and are single-use, but have no rate limit.                                                             | `src/lib/secure-document-link.server.ts:61-68`                            |

## Resolved since 2026-12-09

- **#2 (generated database types stale):** `src/integrations/supabase/types.ts` is regenerated through migration `0154` and updated for `0156` (`home_bootstrap`). Note that `src/lib/codes.functions.ts:117` still carries an outdated comment claiming `is_encashable` is missing from generated types.
- **#21 (`README.md` dead links):** Fixed in this documentation cleanup.

## Not verified

- Full build, lint, typecheck, unit, integration, perf, browser, budget, and coverage runs at `5357788`.
- Whether migrations `0149`, `0152`, `0153`, `0154`, and `0156` are applied in production.
- Which duplicate copy of each `0065` through `0082` migration is recorded in production.
- Whether every sensitive server function calls `requireTwoStepSession` (enforcement is per function, not global).
