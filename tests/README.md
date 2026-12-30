# Test suite reference

Reference for the CheckInDaily test layout, commands, coverage gate, and CI workflow.

## Directory layout

| Directory            | Count                                  | Purpose                                                                                                |
| -------------------- | -------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `tests/unit/`        | 270 files (about 100 scan source text) | Pure business logic, property-based checks (`fast-check`), design guardrails, and static checks        |
| `tests/integration/` | 54 files (40 `real-db-*.test.ts`)      | Simulated database and RLS tests plus live Postgres migration replay, RLS, and column-privilege checks |
| `tests/perf/`        | 3 files                                | `approvals-render-perf.test.ts`, `payroll-perf.test.ts`, and `performance.test.ts`                     |
| `tests/e2e/`         | 18 specs (two in `mobile/`)            | Playwright browser journeys against mock Supabase fixtures                                             |
| `tests/a11y/`        | 3 specs                                | `accessibility.spec.ts`, `landing.spec.ts`, and `mobile-core.spec.ts` (axe-core)                       |
| `tests/quality/`     | 2 specs                                | `design-quality.spec.ts` and `state-coverage.spec.ts`                                                  |
| `tests/visual/`      | 1 spec, 30 `*-linux.png` baselines     | `screens.spec.ts` and `tests/visual/baselines/*-linux.png`                                             |
| `tests/types/`       | 1 file                                 | `bun-test.d.ts`                                                                                        |
| `tests/fixtures/`    | 10 files                               | Shared DB, auth, seed, teardown, time-control, warmup, env isolation, and Playwright mock fixtures     |

Key fixture files:

- `tests/fixtures/isolate-env.ts`: `bun test` preload blocking live Supabase credentials.
- `tests/fixtures/real-db.ts`: Postgres connection helper with per-test transaction rollback.
- `tests/fixtures/storage-schema-shim.sql`: `IF NOT EXISTS` minimal `storage` tables for bare Postgres images.
- `tests/fixtures/playwright-fixtures.ts`: Playwright `test` extension with session injection, mock Supabase routes, health-probe mock, and browser error guard.
- `tests/fixtures/global-warmup.ts`: visits routes once before Playwright runs to avoid cold-compile timeouts.

## Commands (`package.json`)

| Command                      | Underlying command                                                                                                                      |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `bun test` / `bun run test`  | `bun test tests/unit tests/integration tests/perf`                                                                                      |
| `bun run test:unit`          | `bun test tests/unit`                                                                                                                   |
| `bun run test:integration`   | `bun test tests/integration/apply-migrations.test.ts && bun test tests/integration --test-name-pattern "^(?!Live Migration Execution)"` |
| `bun run test:perf`          | `bun test tests/perf`                                                                                                                   |
| `bun run test:coverage`      | `bun run scripts/check-coverage.ts`                                                                                                     |
| `bun run test:e2e`           | `playwright test tests/e2e`                                                                                                             |
| `bun run test:a11y`          | `playwright test tests/a11y`                                                                                                            |
| `bun run test:quality`       | `playwright test tests/quality`                                                                                                         |
| `bun run test:visual`        | `playwright test --project=visual`                                                                                                      |
| `bun run test:visual:update` | `playwright test --project=visual --update-snapshots=changed`                                                                           |
| `bun run test:budgets`       | `bun scripts/check-budgets.ts` (requires a production build first; see `docs/ci-budgets.md`)                                            |
| `bun run test:all`           | `bun test tests/unit tests/integration tests/perf && playwright test`                                                                   |

> [!NOTE]
> `bun run test:all` runs bare `playwright test`, which includes the `quality`, `mobile`, `visual`, and `quarantine` projects unless you pass `--project` flags.

## Coverage gate (`scripts/check-coverage.ts`)

`bun run test:coverage` runs `bun test --coverage tests/unit tests/integration` and enforces **90% line coverage** on all 11 modules:

- `src/lib/payroll.ts`
- `src/lib/leave-balance.server.ts`
- `src/lib/chain-flow.server.ts`
- `src/lib/approval.ts`
- `src/lib/fnf.ts`
- `src/lib/tax.ts`
- `src/lib/offboarding.server.ts`
- `src/lib/attendance.ts`
- `src/lib/month.ts`
- `src/lib/timezone.ts`
- `src/lib/notify.server.ts`

`bun run test:coverage` is not run in CI; run it locally.

## Real-Postgres tests

The 40 `tests/integration/real-db-*.test.ts` files, `apply-migrations.test.ts`, and `payroll-overlap-db.test.ts` skip locally unless `TEST_DATABASE_URL` is set. When `CI=true`, missing `TEST_DATABASE_URL` causes failure instead of skipping.

Run them only against a local throwaway Postgres container (never your local Supabase dev database):

```bash
docker run -d --name check-in-test-pg -e POSTGRES_PASSWORD=postgres -p 54329:5432 supabase/postgres:17.6.1.178
export TEST_DATABASE_URL="postgresql://supabase_admin:postgres@127.0.0.1:54329/postgres"
bun run test:integration
```

- `apply-migrations.test.ts` mutates the database and cannot be rerun on the same container. Recreate the container before replaying migrations.
- `real-db-*.test.ts` seed fixtures inside a transaction and roll it back after each test.
- Use `supabase_admin` instead of `postgres` so tests can run `SET ROLE authenticated | anon | service_role` and write `auth.users`.

## Playwright configuration (`playwright.config.ts`)

- Runs against `bun run dev` on port `8080` with `timezoneId: "Asia/Kolkata"`.
- When `SUPABASE_URL` and `VITE_SUPABASE_URL` are unset, injects placeholder environment variables (`mockproject.supabase.co`, `mock-publishable-key`). `tests/fixtures/playwright-fixtures.ts` intercepts `*.supabase.co` requests with mock responses.
- Projects:
  - `e2e-chromium`: desktop specs excluding `PHONE_SPECS`, `VISUAL_SPECS`, and `@flaky|@quarantine`.
  - `mobile`: `360x740` viewport for `tests/e2e/mobile/**/*.spec.ts` and `tests/a11y/mobile-core.spec.ts`.
  - `visual`: `tests/visual/**/*.spec.ts` compared against `tests/visual/baselines/{arg}-{platform}{ext}`.
  - `quarantine`: specs matching `@flaky|@quarantine`.
- `browserErrorGuard` fails a test on any uncaught `pageerror` or `console.error`. Keep `IGNORED_BROWSER_ERRORS` (`tests/fixtures/playwright-fixtures.ts:320`) empty unless an upstream bug cannot be fixed locally; link the upstream issue in a comment.

## Continuous integration (`.github/workflows/ci.yml`)

| Job                  | Steps and configuration                                                                                                                                                                                |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `check`              | `bun install --frozen-lockfile`, `bun run lint`, `bun run typecheck`, `bun run typecheck:tests`, `bun run test:unit`, `bun run build`, `bun run test:budgets`                                          |
| `dependency-notices` | Runs `bun audit`; fails on high and critical notices. Not needed by `ci-passed`, so it turns red on its own                                                                                            |
| `database-tests`     | Starts `supabase/postgres:17.6.1.178` service container; runs `bun run test:integration` and `bun run test:perf`                                                                                       |
| `browser-tests`      | Installs Chromium and runs `bunx playwright test --project=e2e-chromium --project=mobile` against `bun run dev` with mock env vars from `playwright.config.ts`; uploads `playwright-report` on failure |
| `ci-passed`          | Verifies `check`, `database-tests`, and `browser-tests` all succeeded (single required status check)                                                                                                   |

CI does **not** run `test:coverage`, `test:visual`, or the `quarantine` project.
