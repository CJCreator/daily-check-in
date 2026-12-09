# Risks and surprises

Checked 2026-12-09 at `1fb19ab`. "Leave" in the last column means it matters for the planned
change (adding a new leave type).

## Health check, measured today

Run one at a time on a fresh install (`bun install --frozen-lockfile`) in a clean worktree:

| Check | Result |
|---|---|
| `bun run typecheck` | pass, 0 errors |
| `bun run typecheck:tests` | pass, 0 errors (65 s) |
| `bun run lint` | pass, 0 errors, **248 warnings** (244 are "uses `any`") |
| `bun run test:unit` | **2,418 pass, 0 fail**, 184 files (66 s) |
| `bun run build` | pass (52 s), Vercel output generated |
| `bun run test:integration`, `test:perf`, `test:e2e`, `test:a11y` | **not run**: need an empty Postgres or Docker + Supabase CLI. CI runs integration and perf; nobody ran the browser suites in this check. |
| `bun run test:budgets`, `test:coverage` | not run |

## High

| # | Risk | Evidence | Why it matters | Leave |
|---|---|---|---|---|
| 1 | **Editing an old migration re-runs it on production.** The runner tracks applied files by a hash of their contents, not their name. | `scripts/migrate-supabase.ts:84-95` | A typo fix in an applied file replays the whole file against live payroll data. Always fix forward with a new file. | yes |
| 2 | **Generated database types are two weeks stale.** Last regenerated 2026-11-25; tables added from about migration 0120 onward (`overtime_requests`, `payroll_owners`, `data_requests`, `bank_detail_changes`, `secure_document_links`) and columns like `is_encashable` are missing. No regenerate command is documented. | `src/integrations/supabase/types.ts`, `src/lib/codes.functions.ts:113-114` | Typecheck passes, but it is not checking queries on those tables; code uses casts. A wrong column name fails only at runtime. | yes |
| 3 | **Most server functions bypass row-level security.** They check permission with the user's client, then read and write with the service-role client (about 31 copies of the same `admin()` helper). | `src/lib/data-request.functions.ts:107-108`, `src/lib/authz.server.ts:29,61` | One forgotten `requirePermission` call exposes or changes another person's data, and the database will not stop it. Review every new server function for its permission check first. | yes |
| 4 | **An employee with no balance row for the new leave type borrows the Casual Leave allowance in payroll.** Balance rows come from monthly accrual (only when the monthly allowance is above zero), a request, or the Balances import screen. A quota-only rule is never accrued. | `src/lib/payroll-inputs.server.ts:128-131`, `src/lib/payroll.ts:1357-1366`, `src/lib/leave-balance.server.ts:754-768` | If HR marks the new code directly on attendance, or sets only an annual quota, staff can take the leave without being docked, or eat into the CL allowance. Load opening balances when the type goes live. | yes |
| 5 | **Leave submission is not atomic.** Several inserts happen in sequence; a failure part-way is undone by hand-written deletes. | `src/lib/approvals.functions.ts:544-559` | If the undo itself fails (network blip), half a request remains: a request with no attendance rows, or the reverse. | yes |

## Medium

| # | Risk | Evidence | Why it matters | Leave |
|---|---|---|---|---|
| 6 | **Only `CL` turns into loss of pay when overdrawn**, from a hard-coded list. Every other type is refused at zero balance. | `src/lib/leave-approval.server.ts:152-158` | If the new leave should behave like CL, this needs a code change (preferably a rule flag, not another hard-coded code). | yes |
| 7 | **The payslip lumps all paid leave types into one "Casual Leave" line.** | `src/lib/payroll.ts:627,1602,1731` | A new type will show as Casual Leave on payslips and exports. | yes |
| 8 | **Hard-coded leave lists remain** despite the "leave types are data" design. | `src/lib/worktime.ts:891`, `src/lib/hr-reports.ts:448` | The new type is silently left out of the timekeeping "leave used" count and the absence report. | yes |
| 9 | **Migration numbers 0065–0082 are used twice**, and 17 files are skipped by name; 0077 is re-ordered by a special case; 0119 does not exist. | `scripts/migrate-supabase.ts:19-37,56-64` | Sorting by name alone gives the wrong order; a new file with a reused number may be mis-ordered or skipped. Next number is 0145. | yes |
| 10 | **Browser and real-database tests are not part of the local habit.** Integration tests skip quietly without `TEST_DATABASE_URL` (they fail only in CI). E2E needs Docker, the Supabase CLI and two-step sign-in fixtures for HR/Admin. | `tests/integration/skip-guard.ts:9-18`, `docs/runbooks/local-e2e.md` | A change can pass every local check and still break a database rule or a screen. The approval flow for a new leave type is exactly this kind of change. | yes |
| 11 | **Production server runtime is a beta**: `nitro 3.0.260603-beta` (an RC is now out). TanStack Start is pinned two minors behind. | `package.json:90,59` | Upgrades of either can change how the app is bundled for Vercel; do them on their own branch with a preview deploy. | no |
| 12 | **Major versions behind**: zod 3 (4 is out), TypeScript 5.9 (7 is out), lucide-react 0.575 (1.x is out), ESLint 9 (10 is out). | `bun outdated`, 2026-12-09 | Not urgent; each is a separate migration project. Don't mix them into feature work. | no |
| 13 | **Owner decisions live outside git.** `.swarm/notes.md` holds decisions such as the 3-day final-stage escalation, the half-day overcharge clean-up and the EPF ceiling split. It is ignored by git (`.swarm/.gitignore`). `.scratch/` is tracked but stale and links to another machine's paths. | `.scratch/db-schema-audit.md:12` | A new developer or agent cannot see why some rules exist. Move decisions that still matter into `docs/adr/`. | no |
| 14 | **Very large modules.** `src/lib/payroll.server.ts` 3,049 lines, `src/lib/approvals.functions.ts` 2,416, `src/lib/fnf.server.ts` 2,186. | file line counts | Hard to review; many source-scan tests pin code to these files, so moving code breaks tests. | yes |
| 15 | **Source-scan tests.** 56 unit test files read source code as text. | e.g. `tests/unit/half-day-balance.test.ts`, `tests/unit/audit-coverage.test.ts` | Refactors that move code fail tests even when behaviour is unchanged. Search `tests/` for a file name before moving code out of it. | yes |

## Low

| # | Risk | Evidence |
|---|---|---|
| 16 | The content security policy is report-only and still allows inline scripts. | `src/server.ts:88-92` |
| 17 | If `CRON_SECRET` is missing in production, cron routes fall back to a per-job token lookup in the database. Keep `CRON_SECRET` set in Vercel. | `src/lib/cron-job.server.ts:268-283` |
| 18 | `postgres` is a dev-only package but `db:migrate:prod` needs it; a production-only install cannot run migrations. | `package.json:91`, `scripts/migrate-supabase.ts:16` |
| 19 | Duplicate formatters for rupees and IST dates. | `src/features/payroll/helpers.ts:233,243` vs `src/lib/format.ts:48,97` |
| 20 | Two error-toast styles: `toast.error(e.message)` (common, older) and `toastError` (newer, 3 files). | `src/lib/friendly-error.ts:76` |
| 21 | README links to three docs that don't exist. | `README.md:125,127` |
| 22 | `skills-lock.json` and `.kilo/kilo.jsonc` refer to tooling that is no longer in the repo. | `skills-lock.json` |
| 23 | Secure document links have expiry and single use, but no rate limit. Tokens are random, so guessing is impractical. | `src/lib/secure-document-link.server.ts:10` |

## Not verified

- Integration, perf, e2e, a11y, budget and coverage runs (see the health-check table).
- Whether past months can be back-filled for a type added mid-year (the accrual job credits month by month; earlier months are not credited automatically).
- Which copy of each duplicated 0065–0082 migration production actually has.
- Whether every sensitive server function calls `requireTwoStepSession` (it is per function, not global).
