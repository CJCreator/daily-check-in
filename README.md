# CheckInDaily

CheckInDaily manages employee attendance, leave approvals, offboarding, and statutory Indian payroll. It uses TanStack Start (React 19, Vite 8) and Supabase Postgres.

If you are a coding agent, read [AGENTS.md](AGENTS.md) first.

## Architecture

- **Timekeeping and attendance**: clock-in and clock-out punches, break tracking, configurable attendance codes, lockouts, and loss-of-pay deductions.
- **Leave approvals**: multi-stage workflows, configurable leave types, monthly accrual, calendar year rollover, and comp-off expiry.
- **Statutory Indian payroll**: EPF, ESI, Professional Tax (PT), and TDS calculations across old and new tax regimes, with immutable published runs and payslips.
- **Offboarding and Full and Final settlement**: departmental exit checkpoints, gratuity, leave encashment, settlement payslips, and Alumni Vault access.
- **Database-enforced security**: Postgres Row-Level Security (RLS), column grants, `SECURITY DEFINER` functions, and deterministic TypeScript and SQL calculations.

## Prerequisites

- [Bun](https://bun.sh) 1.3.8
- Node.js 20 or later
- A Supabase project (local CLI or hosted cloud)

## Setup

1. Clone the repository and enter the folder:

   ```sh
   git clone <this-repository-url>
   cd daily-check-in
   ```

2. Install dependencies:

   ```sh
   bun install --frozen-lockfile
   ```

3. Copy `.env.example` to `.env`:

   ```sh
   cp .env.example .env
   ```

4. Set these variables in `.env`:

   - `SUPABASE_URL` and `VITE_SUPABASE_URL`: Supabase API URL
   - `SUPABASE_PUBLISHABLE_KEY` and `VITE_SUPABASE_PUBLISHABLE_KEY`: public publishable key
   - `SUPABASE_SERVICE_ROLE_KEY`: server-only service role key
   - `DATABASE_URL`: direct Postgres connection string for migrations and seeding
   - `CRON_SECRET`: secret token for `/api/public/cron/*` routes

5. Start the development server:

   ```sh
   bun run dev
   ```

## Core commands

| Task                                         | Command                   |
| -------------------------------------------- | ------------------------- |
| Start development server                     | `bun run dev`             |
| Build for production                         | `bun run build`           |
| Lint code                                    | `bun run lint`            |
| Type-check app                               | `bun run typecheck`       |
| Type-check tests                             | `bun run typecheck:tests` |
| Format code                                  | `bun run format`          |
| Run unit tests                               | `bun run test:unit`       |
| Run performance tests                        | `bun run test:perf`       |
| Run unit, integration, and performance tests | `bun run test`            |
| Check bundle budgets                         | `bun run test:budgets`    |

## Seed commands

Populate a database with sample organization data, salary structures, leave rules, and holidays:

```sh
bun run seed
bun run seed:verify
bun run seed:rollback
```

## Deployment

- **Application**: Vercel deploys every push to `main` to production and creates preview URLs for other branches. Server functions run in `sin1` (configured in `vite.config.ts`).
- **Database**: Supabase runs in `ap-southeast-1`. Apply migrations in `drizzle/migrations/` by hand with `bun run db:migrate:prod`. The script reads `DATABASE_URL` from `.env.production` and records SHA-256 hashes in `drizzle.__drizzle_migrations`.
- **Scheduled jobs**: Supabase `pg_cron` calls 11 `/api/public/cron/*` routes using `public.app_config` (`app_base_url`). Keep `app_base_url` set to the production URL.

## Documentation

- [AGENTS.md](AGENTS.md): rules and verification workflow for coding agents
- [docs/onboarding/ONBOARDING.md](docs/onboarding/ONBOARDING.md): repository onboarding guide
- [docs/adr/README.md](docs/adr/README.md): architecture decision record index
- [docs/runbooks/local-e2e.md](docs/runbooks/local-e2e.md): local end-to-end test setup
