# Phase 6 working brief (shared by every Phase 6 agent)

Read first: `.scratch/internal-hrms/spec.md` sections 4 (RBAC), 5 (workflows), 6 (screens) and the Phase 6 table in section 7 (WP 6.1-6.9). The work package you were assigned is your scope. Do not do another package's work.

Stack: TanStack Start + React 19 + TypeScript, Supabase Postgres, bun. Repo root: `C:\Users\HP\OneDrive\Desktop\Projects\KIRO\checkindaily\daily-check-in`, branch `main`. Several agents work at the same time on different packages. Do not commit, push or branch.

## Conventions you must follow

1. **Permissions already exist.** `documents.view`, `documents.manage`, `letters.issue`, `assets.manage`, `reports.hr`, `reimbursement.claim` are in `drizzle/migrations/0068_permissions_catalogue.sql` and `src/lib/permissions.ts` (check the exact keys and scopes there before use). Check with `can()` in SQL and `requirePermission` / `holdsAtLeast` in TS (see `src/lib/permissions.ts`, existing `*.functions.ts`). Never add `roles.includes(...)` checks.
2. **One migration per package.** Use exactly the migration number given in your assignment, named `drizzle/migrations/<NNNN>_<snake_case>.sql`. Numbering must stay gapless, so never create a second file and never renumber. It must be idempotent where cheap (`IF NOT EXISTS`), enable RLS on every new table, and write policies with `public.can(...)` (see 0074 for the pattern). Revoke direct INSERT/UPDATE/DELETE from `authenticated` on governed data and write through server functions with the service-role client. Every new SQL function must follow the invariants in `tests/integration/real-db-function-exposure.test.ts` and `real-db-catalog-invariants.test.ts` (trigger and security-definer functions: `REVOKE EXECUTE ... FROM PUBLIC, anon, authenticated` as in 0085). Read those two tests before writing SQL.
3. **Audit.** Sensitive writes call the existing audit helper (find it with `grep -rn "audit_logs" src/lib | head`); follow how `payroll.functions.ts` or `fnf.functions.ts` pass `critical: true`.
4. **Screens.** New route files go in `src/routes/_authenticated/`, stay under 600 lines, and put components and hooks in `src/features/<area>/`. Query-driven screens use `<QueryState>` from `src/components/QueryState.tsx` so nothing shows an empty state while loading or on error. Use existing UI primitives (`src/components/ui/*`, `StatusChip`, `AppShell` with a `title`; the `title` is the page `h1`). One product name: CheckInDaily. No AI wording, no emoji, plain labels.
5. **Navigation.** Add your nav entries with small `Edit` calls in `src/lib/nav.ts` (see how `/policies` was added) and `src/lib/command-palette.ts`. Other agents edit those files too, so re-read the exact lines right before editing and make small edits only. Do NOT use `Write` on shared files.
6. **Shared generated or hand-kept files.** `src/routeTree.gen.ts`: add your routes by hand with small `Edit` calls following the existing pattern (the build regenerates it at the end; do not run `vite build` or `bun run dev` yourself). `src/integrations/supabase/types.ts`: hand-add only your tables, functions and columns with small `Edit` calls.
7. **Tests.**
   - Unit tests in `tests/unit/` for pure logic (`bun:test`, not vitest).
   - Real-database tests in `tests/integration/real-db-<area>.test.ts` using `asRole(role, fn, { persona, extraSeed })` from `tests/fixtures/real-db.ts`; they must cover the permission matrix for your tables (who can read, who can write, who cannot) and every rule you add in SQL. Every case rolls back.
   - A verification database is running. Apply your migration to it once with:
     `docker exec -i -e PGPASSWORD=postgres kiro-verify-pg psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 < drizzle/migrations/<your file>.sql`
     and run your DB tests with:
     `TEST_DATABASE_URL=postgresql://supabase_admin:postgres@127.0.0.1:54330/postgres bun test tests/integration/<your test file>`
     Run only your own test files plus `real-db-function-exposure.test.ts` and `real-db-catalog-invariants.test.ts` against it. Do not run the whole integration suite, do not drop or recreate the database, and never touch other agents' tables. The lead replays all migrations on a fresh database at the end.
8. **Do not run** the full unit suite, `eslint --fix .` on the repo, Playwright, or `bun run build`. Run `bunx eslint <your files> --fix`, `bun run typecheck` (ignore errors in other agents' files that are mid-edit; retry once), and the unit tests you wrote or touched.
9. **Copy and behavior.** Match existing patterns (see `src/features/payroll`, `src/features/approvals`, `src/lib/fnf.functions.ts` for server-function and hook structure). Money is rupees with 2 decimals, dates are IST (`src/lib/timezone.ts`). Keep new code in files under 600 lines.

## Report format (final message)
Files created and changed (with line counts for routes), the migration number and what it does, permissions used, tests added and their pass counts, exact commands you ran, and anything you could not verify or that another package must pick up. Do not claim a check you did not run.
