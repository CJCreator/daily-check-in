# Local-only E2E environment

Seeded E2E commands mutate data (approve, publish, settle, and purge). Run them only against the local Docker Supabase stack, never against the hosted project. The `scripts/e2e/` tooling fails closed if any environment variable points away from localhost.

## Prerequisites

- Docker Desktop running.
- Supabase CLI installed. Run `supabase start` once in the repository root (`supabase/config.toml` holds project ID and auth settings; schema comes from `drizzle/migrations`).
- Bun installed.

No `.env` file is needed or read. Every `e2e:*` script runs `bun --no-env-file` and spawns child `bun` processes the same way. URLs and keys come only from `supabase status -o env`.

## Commands

| Command                                      | Action                                                                                                                                                                            |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bun run e2e:rebuild`                        | Runs `supabase db reset --local`, replays `drizzle/migrations/NNNN_*.sql` in order, and records each file in `e2e_meta.applied_migrations`. Stops on the first failure.           |
| `bun run e2e:migrate`                        | Applies every migration missing from the ledger in order. Set-based: fills gaps numbered below the current maximum.                                                               |
| `bun run e2e:seed`                           | Runs `scripts/seed-company.ts --with-test-personas` in `supabase_client` mode against the local API. Forward extra flags after `--`, for example `bun run e2e:seed -- --dry-run`. |
| `bun run e2e:preflight`                      | Checks the host guard, verifies the ledger matches files on disk, and runs `seed-company.ts --verify`. Pass `--schema-only` to stop after the ledger check.                       |
| `bun run e2e:with-local-env -- <cmd> [args]` | Runs any command inside the guarded local environment, for example `bun run e2e:with-local-env -- bun scripts/grant-admin.ts <email>`.                                            |

Start from a clean local stack:

```bash
supabase start
bun run e2e:rebuild
bun run e2e:seed
bun run e2e:preflight
```

## Host guard (`scripts/e2e/local-env.ts`)

Every script constructs its environment from `supabase status -o env`:

- Exports `SUPABASE_URL`, `VITE_SUPABASE_URL` (`API_URL`), `SUPABASE_PUBLISHABLE_KEY`, `VITE_SUPABASE_PUBLISHABLE_KEY` (`PUBLISHABLE_KEY`, or `ANON_KEY` on older CLIs), `SUPABASE_SERVICE_ROLE_KEY`, and `TEST_DATABASE_URL` (`DB_URL`).
- Unsets `DATABASE_URL` and `LOVABLE_DB_MIGRATION_URL` so seeding uses the Supabase client against the local API instead of direct Postgres.
- Clears `ZOHO_CLIQ_WEBHOOK_URL` and `CRON_HEARTBEAT_URL`.
- Checks inherited values of `SUPABASE_URL`, `VITE_SUPABASE_URL`, `DATABASE_URL`, `LOVABLE_DB_MIGRATION_URL`, `TEST_DATABASE_URL`, and `SUPABASE_DB_URL` before replacing them, plus `API_URL` and `DB_URL` from the CLI. If any resolves outside `127.0.0.1` or `localhost`, exits `1` and names the variable.
- Logs one line containing the API and DB host and port. Key values are never printed.

Example refusal:

```text
[local-env] REFUSED: LOVABLE_DB_MIGRATION_URL points at a non-local host (aws-0-ap-south-1.pooler.supabase.com:6543); e2e scripts only run against 127.0.0.1 or localhost
```

## Migration ledger and replay ordering

`supabase db reset --local` produces an empty Supabase database because this repository has no `supabase/migrations` directory. `e2e:rebuild` and `e2e:migrate` apply `drizzle/migrations` files via the `postgres` driver, one file per multi-statement query, matching `tests/integration/apply-migrations.test.ts`.

`e2e:migrate` uses `scripts/e2e/migrations.ts`, which applies three ordering rules for fresh replays:

- `SQUASHED_SYNC_MIGRATIONS` skips the consolidated snapshot files from `0065` through `0076` (leaving out `0065`, `0066`, `0067`, `0068`, `0069`, `0070`, `0072`, `0073`, `0075`, and `0076`), which duplicate granular migrations.
- The `0074` pair runs `0074_hr_policies_on_permissions.sql` before `0074_employee_documents_asset_register.sql` because the second file calls `has_org_permission` defined by the first.
- `0077_scope_reference_table_reads.sql` runs after `0095_locations_holiday_calendars.sql` because `0077` tightens policies on the `locations` table created by `0095`.

Each applied file is recorded in `e2e_meta.applied_migrations (name, applied_at, sha256)`. That schema is revoked from `anon` and `authenticated`. When the ledger differs from disk, `e2e:preflight` prints:

```text
[preflight] SCHEMA FAILED
first missing migration: 0042_offboarding_lifecycle.sql creates: function public.can_edit_work_session, ...
missing from ledger (1): 0042_offboarding_lifecycle.sql
run `bun run e2e:migrate` (gaps) or `bun run e2e:rebuild` (full reset)
```

Object names are parsed from SQL `CREATE` statements (`TABLE`, `FUNCTION`, `VIEW`, `TYPE`, `INDEX`, `POLICY`, `TRIGGER`, `SCHEMA`, and related kinds). Migrations that only alter rows or grant privileges report no created objects.

## Add a migration

1. Add `drizzle/migrations/NNNN_name.sql`.
2. Run `bun run e2e:migrate` to apply it to the running local stack (or `bun run e2e:rebuild` for a clean replay).
3. Run `bun run e2e:preflight --schema-only` to verify the ledger matches disk.

## Troubleshoot common errors

- `supabase status exited 1`: the local stack is stopped. Run `supabase start`.
- `REFUSED: <VAR> points at a non-local host`: unset that variable in your shell and rerun. Do not override the guard.
- `migration NNNN failed: ...`: the failing file was not recorded and later files did not run. Fix the SQL and rerun `bun run e2e:migrate`.
- Edits to an already-applied file are not detected by the ledger diff (`sha256` is stored for inspection only). Run `bun run e2e:rebuild`.

## Validate changes

```bash
bun test tests/unit/e2e-local-env.test.ts
bun run e2e:rebuild && bun run e2e:preflight --schema-only
```
