# Agent instructions

CheckInDaily manages employee attendance, leave approvals, offboarding, and statutory Indian payroll.

## Stack and regions

- Runtime and build: Bun 1.3.8, Vite 8
- Application: TanStack Start 1.168, TanStack Router 1.170, TanStack Query 5, React 19, Tailwind 4, zod 3
- Database: Supabase Postgres
- End-to-end tests: Playwright
- Regions: `sin1` (Vercel functions, set in `vite.config.ts`) and `ap-southeast-1` (Supabase)

## Git and deployment rules

- `main` deploys directly to production on Vercel. Do not push or merge to `main` without explicit owner approval.
- Do not rewrite published history. Do not force push, rebase, amend, or squash pushed commits.
- Do not edit `src/routeTree.gen.ts` or `src/integrations/supabase/types.ts` by hand.

## Database and migration rules

- SQL migrations live in `drizzle/migrations/`. Pushing code never changes the database.
- Apply migrations by hand with `bun run db:migrate:prod`. Never run it against production without explicit owner instruction.
- Ship code that works both before and after its migration runs, or apply the migration first.
- Never edit an applied migration. `scripts/migrate-supabase.ts` tracks SHA-256 hashes in `drizzle.__drizzle_migrations`. Fix forward with a new migration file.
- The next migration number is `0157`. Confirm against `drizzle/migrations/` before you add a file.
- Migrations `0149`, `0152`, `0153`, `0154`, and `0156` may not be applied in production yet. Ask before you assume they exist in production.

## Data access and security rules

- Always check `error` on every Supabase call. Never treat a failed read as empty data, especially in payroll, leave, and scheduled jobs.
- Use `fetchAll` (`src/lib/fetch-all.ts`) with a fixed `order` for tables that can exceed 1,000 rows.
- Keep `home_bootstrap` (`drizzle/migrations/0156_home_bootstrap.sql` and `src/lib/home-bootstrap.ts`) returning the same rows as the separate Home queries. Update both together with a new migration.
- Browser reads go through Postgres Row-Level Security (RLS).
- Server writes run in server functions that call `requirePermission` or `requireOrgPermission` before they dynamically import `admin()`.
- ESLint blocks static imports of `*.server` modules from `src/**/*.functions.ts`, except `authz.server`. Use `await import()` inside the handler.
- Use `dbError` (`src/lib/user-message.ts`) so raw database text never reaches clients. ESLint blocks throwing `new Error(error.message)` and rethrowing raw PostgREST errors in `src/lib/`.
- Call `requireTwoStepSession` (`src/lib/mfa.server.ts`) for sensitive money, role, and bank changes.

## Testing rules

- For bug fixes, write a failing test first.
- Never skip or weaken a test to make it pass.
- Before you change `src/`, note that 104 files in `tests/unit/` read source files directly.

## Verification commands before pushing

| Change type | Command                                                        | Notes                                                                              |
| ----------- | -------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| Always      | `bun run lint`                                                 | Run ESLint and Prettier checks                                                     |
| Always      | `bun run typecheck`                                            | Type-check application code                                                        |
| Always      | `bun run typecheck:tests`                                      | Type-check test code                                                               |
| Always      | `bun run test:unit`                                            | Run unit tests                                                                     |
| Always      | `bun run test:perf`                                            | Run performance tests                                                              |
| Database    | `bun run test:integration`                                     | Point `TEST_DATABASE_URL` at a throwaway local Supabase Postgres, never production |
| UI          | `bunx playwright test --project=e2e-chromium --project=mobile` | Run desktop and mobile end-to-end checks                                           |
| Bundle      | `VERCEL=1 bun run build` then `bun run test:budgets`           | Initial JS budget limit is 321 KB                                                  |

## Documentation map

- [docs/onboarding/ONBOARDING.md](docs/onboarding/ONBOARDING.md): repository setup and architecture overview
- [docs/onboarding/CONVENTIONS.md](docs/onboarding/CONVENTIONS.md): coding and review conventions
- [docs/onboarding/RISKS.md](docs/onboarding/RISKS.md): known operational and technical risks
- [docs/adr/README.md](docs/adr/README.md): architecture decision record index
- [docs/runbooks/](docs/runbooks/): operational procedures (`admin-recovery.md`, `backup-and-restore.md`, `local-e2e.md`)
- [docs/ci-budgets.md](docs/ci-budgets.md): bundle and performance budgets
- [docs/design/DESIGN.md](docs/design/DESIGN.md): UI design system rules
- [tests/README.md](tests/README.md): test layout and execution reference
