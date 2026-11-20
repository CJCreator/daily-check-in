# Runbook: local-only E2E environment

The seeded E2E suites mutate data (approve, publish, settle, purge). They must only ever run against
the local Docker Supabase stack, never the hosted project (DEC-1, REQ-003). The `scripts/e2e/` tooling
pins every run to the local stack, fail-closed.

## Prerequisites

- Docker Desktop running.
- Supabase CLI installed; `supabase start` once in the repo (`supabase/config.toml` only carries the
  project id and auth settings; the schema comes from `drizzle/migrations`).
- Bun.

No `.env` is needed, and none is read: every `e2e:*` script runs `bun --no-env-file`, and every child
`bun` it spawns is started the same way. The only source of URLs and keys is `supabase status -o env`.

## Commands

| Command                                      | What it does                                                                                                                                                                                |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bun run e2e:rebuild`                        | `supabase db reset --local`, then replay `drizzle/migrations/NNNN_*.sql` 0000..latest in order, recording each file in `e2e_meta.applied_migrations`. Stops at the first failure (REQ-005). |
| `bun run e2e:migrate`                        | Apply every migration file that the ledger does not contain, in order. Set-based: a file numbered below the current maximum that arrived later (a gap) is applied too.                      |
| `bun run e2e:seed`                           | `scripts/seed-company.ts --with-test-personas` in `supabase_client` mode against the local API. Extra arguments are forwarded: `bun run e2e:seed -- --dry-run`.                             |
| `bun run e2e:preflight`                      | Guard, ledger equals the files on disk, then `seed-company.ts --verify`. `--schema-only` stops after the ledger check (REQ-004).                                                            |
| `bun run e2e:with-local-env -- <cmd> [args]` | Run any command under the guarded environment, e.g. `bun run e2e:with-local-env -- playwright test tests/e2e-seeded`.                                                                       |

A fresh run from nothing:

```bash
supabase start
bun run e2e:rebuild
bun run e2e:seed
bun run e2e:preflight
```

## The guard (`scripts/e2e/local-env.ts`)

Every script starts by building its environment from `supabase status -o env`:

- Exports `SUPABASE_URL`, `VITE_SUPABASE_URL` (= `API_URL`), `SUPABASE_PUBLISHABLE_KEY`,
  `VITE_SUPABASE_PUBLISHABLE_KEY` (= `PUBLISHABLE_KEY`, or `ANON_KEY` on older CLIs),
  `SUPABASE_SERVICE_ROLE_KEY` and `TEST_DATABASE_URL` (= `DB_URL`).
- Unsets `DATABASE_URL` and `LOVABLE_DB_MIGRATION_URL`, so the seed cannot take its direct-Postgres
  path and lands on the Supabase-client path against the local API.
- Sets `ZOHO_CLIQ_WEBHOOK_URL` and `CRON_HEARTBEAT_URL` to the empty string.
- Refuses, exit 1, naming the variable, when any of `SUPABASE_URL`, `VITE_SUPABASE_URL`,
  `DATABASE_URL`, `LOVABLE_DB_MIGRATION_URL`, `TEST_DATABASE_URL`, `SUPABASE_DB_URL` in the inherited
  shell, or `API_URL` / `DB_URL` from the CLI, resolves to a host other than `127.0.0.1` or
  `localhost`. The check runs on the inherited values _before_ they are replaced: a shell configured
  for the hosted project is refused, not silently overridden.
- Logs one line with the API and DB host:port. Key values are never printed.

Example refusal:

```
[local-env] REFUSED: LOVABLE_DB_MIGRATION_URL points at a non-local host (aws-0-ap-south-1.pooler.supabase.com:6543); e2e scripts only run against 127.0.0.1 or localhost
```

## The migration ledger

`supabase db reset --local` produces an empty Supabase database (there is no `supabase/migrations`
directory). `e2e:rebuild` and `e2e:migrate` apply the drizzle files with the `postgres` driver, one
file per multi-statement query, the same way `tests/integration/apply-migrations.test.ts` does.

Each successful file is inserted into `e2e_meta.applied_migrations (name, applied_at, sha256)`. The
schema is revoked from `anon` and `authenticated`. `e2e:preflight` compares that table with the
directory and, on a mismatch, prints:

```
[preflight] SCHEMA FAILED
first missing migration: 0042_offboarding_lifecycle.sql creates: function public.can_edit_work_session, ...
missing from ledger (1): 0042_offboarding_lifecycle.sql
run `bun run e2e:migrate` (gaps) or `bun run e2e:rebuild` (full reset)
```

The object list is read from the SQL (`CREATE TABLE | FUNCTION | VIEW | TYPE | INDEX | POLICY |
TRIGGER | SCHEMA | ...`). A migration that only alters or grants is reported as creating no objects.

## Adding a migration

1. Add `drizzle/migrations/NNNN_name.sql`.
2. `bun run e2e:migrate` applies it to the running local stack (or `e2e:rebuild` for a clean replay).
3. `bun run e2e:preflight --schema-only` confirms the ledger matches.

## Troubleshooting

- `supabase status exited 1`: the stack is not running. `supabase start`.
- `REFUSED: <VAR> points at a non-local host`: unset that variable in the shell (or stop exporting
  the hosted project's connection string) and rerun. Do not pass `--allow-remote` to anything.
- `migration NNNN failed: ...`: the file is not in the ledger; fix the SQL and rerun `e2e:migrate`,
  which resumes at that file. Nothing after it was applied.
- Changing an already-applied migration file is not detected by the ledger diff (the sha256 is
  recorded for inspection only); run `e2e:rebuild`.

## Validation

- `bun test tests/unit/e2e-local-env.test.ts` — guard, `.env` isolation, ledger diff, object naming.
- `bun run e2e:rebuild && bun run e2e:preflight --schema-only` — full replay on the local stack.
