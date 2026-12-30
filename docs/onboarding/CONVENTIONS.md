# Conventions for working in this repo

This reference lists the coding and workflow rules observed at commit `5357788` (2026-12-30).
When older and newer patterns coexist, follow the newer pattern named here.
Read [AGENTS.md](../../AGENTS.md) first; its deploy and migration rules override this file.

## Ground rules

- `main` deploys straight to production. Do not push directly to `main` or rewrite pushed history.
- The database changes only when you run `bun run db:migrate:prod`. Ship code that works both before and after its migration runs.
- Treat leave types, attendance codes, leave rules, salary rules, and approval chains as data. Read `payroll_treatment` or rule columns instead of hardcoding short codes like `"CL"` (`src/lib/attendance.ts:14-21`, `src/lib/today-roster.ts:35-36`).
- Do not edit generated files: `src/routeTree.gen.ts` and `src/integrations/supabase/types.ts`.

## File placement

- Keep `src/lib/` flat with kebab-case filenames. Pick the suffix by runtime target:
  - `x.ts`: pure logic with no I/O (`src/lib/payroll.ts`, `src/lib/attendance.ts`).
  - `x.server.ts`: server-only logic, may use the service-role client (`src/lib/leave-balance.server.ts`).
  - `x.functions.ts`: server functions called by the browser (`src/lib/codes.functions.ts`).
  - `x.queries.ts`: browser read queries (`src/lib/attendance.queries.ts:11`).
- Place area UI in `src/features/<area>/` (`components/` and `hooks/useX.ts`).
- Place shared UI in `src/components/` and shadcn components in `src/components/ui/`.
- Add authenticated pages under `src/routes/_authenticated/`. Register every route in `NAV_ROUTES` (`src/lib/nav.ts:537`), which drives navigation and role guards.

## Server functions

Follow the shape in `src/lib/codes.functions.ts:43-56`:

```ts
export const saveThing = createServerFn({ method: "POST" }) // GET for reads, POST for writes
  .middleware([requireSupabaseAuth])
  .validator((input: z.infer<typeof schema>) => schema.parse(input))
  .handler(async ({ data, context }) => {
    await requirePermission(
      context.supabase,
      "policies.manage",
      "Only HR and Admin can ...",
    );
    const db = await admin();
    // ...
  });
```

- Use `.validator(...)` (168 uses). Do not use `.inputValidator(...)` (0 uses). Reuse shared schemas from `src/lib/validation.ts:12`.
- Name functions verb-first without a suffix (for example, `saveAttendanceCode`). Do not add a `Fn` suffix.
- Call `requirePermission` or `requireOrgPermission` (`src/lib/authz.server.ts:29,61`) with `context.supabase` before reading or writing privileged data. Both helpers fail closed.
- Use `admin()` from `src/lib/server-utils.server.ts:21` or a local dynamic import inside the handler (`src/lib/data-request.functions.ts:73-76`). The service-role client bypasses row-level security.
- Do not add static imports of `*.server.ts` modules in `*.functions.ts` files. Only `authz.server` is allowed as a static import (`eslint.config.js:77-81`).
- Call `requireTwoStepSession` (`src/lib/mfa.server.ts:14`) on sensitive money, role, and bank actions for HR and Admin. Sensitive RPCs enforce `aal2` in Postgres too (`drizzle/migrations/0141_require_aal2_sensitive_rpcs.sql:36-61`).
- Never write to tables from the browser. Keep browser queries read-only under row-level security.

## Errors and audit

- Check `error` on every Supabase call (`select`, `insert`, `update`, `delete`, `rpc`). Do not ignore failed calls or return fallback data on unexpected errors.
- Throw fixed, user-safe text or `dbError(error, "...")` (`src/lib/codes.functions.ts:59,89,122`). Import `dbError` from `@/lib/user-message` (`src/lib/user-message.ts:152`) or its re-export in `@/lib/server-utils.server.ts:11`. Never rethrow raw database messages.
- In browser code, use `toastError` from `src/lib/friendly-error.ts:86` (52 files) instead of `toast.error(e.message)` (22 files).
- Audit pay, role, bank, tax, and policy changes with `recordCriticalAudit` (`src/lib/audit-events.server.ts:14`). The action fails if the audit write fails. Use `recordRoutineAudit` (`:23`) for other events. `tests/unit/audit-coverage.test.ts` checks coverage.

## Data fetching and state

- Use TanStack Query for server state; do not add route loaders. Export shared reads with `queryOptions` (`codesQuery` in `src/lib/attendance.queries.ts:11`).
- Use `fetchAll` (`src/lib/fetch-all.ts:22`, re-exported by `src/lib/fetch-all.server.ts` and `src/lib/server-utils.server.ts:10`) for any table query that can exceed PostgREST's 1,000-row cap.
- Keep `home_bootstrap` (`src/lib/home-bootstrap.ts:201,242`, migration `0156`) in parity with individual Home queries. When you change a Home query key, filter, or shape, update both `loadHomeBootstrap` and the SQL RPC so fallback reads match.
- Use the key factory and cache times in `src/lib/queryKeys.ts` for new queries.
- After a write, invalidate affected queries by prefix (`src/components/leave/LeaveRequestSheet.tsx:241-245`), including `["home-bootstrap"]` when Home data changes.
- Validate search params with `validateSearch` (`src/routes/_authenticated/approvals.tsx:43`).

## Money, dates, and locale

- Get calendar dates, months, and years from IST helpers in `src/lib/timezone.ts` (`getTodayInIst` at `:9`). Store dates as `YYYY-MM-DD` strings. Do not derive calendar days from `new Date()`.
- Format rupees and IST dates with `src/lib/format.ts`: `formatDateIst` (`:41`), `formatDateTimeIst` (`:48`), `formatInr` (`:102`), and `formatRupees` (`:127`).

## Database migrations

- Create new migrations at `drizzle/migrations/NNNN_snake_case.sql`. The next number is **`0157`**. Write SQL by hand.
- Never edit a migration that may have run anywhere. `scripts/migrate-supabase.ts:86-93` tracks applied files by SHA-256 content hash, so edits replay the file. Fix forward with a new migration.
- Each migration runs inside one transaction (`scripts/migrate-supabase.ts:128-134`). Do not use `CREATE INDEX CONCURRENTLY`.
- Make DDL safe to re-run (`IF NOT EXISTS`, `CREATE OR REPLACE`). Enable row-level security on every new table and grant only required read access to the browser role.
- When replacing `transition_request` or another large function, start from its latest body (`drizzle/migrations/0141_require_aal2_sensitive_rpcs.sql:291`).
- Handle unapplied migrations gracefully. Detect missing tables or functions and return a clear message naming the update (`src/lib/data-request.functions.ts:29`, `src/lib/home-bootstrap.ts:230-258`).
- `src/integrations/supabase/types.ts` is current through migration `0154` and updated for `0156` (`home_bootstrap`). Do not hand-edit `types.ts`; regenerate it when schema changes ship.

## Styling and accessibility

- Configure Tailwind CSS v4 in `src/styles.css` (`@theme inline`) with class-based dark mode.
- Merge classes with `cn()` from `src/lib/utils.ts`; define component variants with `cva`.
- Announce async status changes through `LiveAnnouncer` (`src/components/LiveAnnouncer.tsx`). Preserve focus rings and touch targets (`tests/unit/a11y-focus-and-touch-targets.test.ts`).

## Tests

- Put unit tests in `tests/unit/<kebab-name>.test.ts` and run them with `bun test`. Use `tests/fixtures/test-db.ts`, `tests/fixtures/seed.ts`, and `tests/fixtures/auth-fixtures.ts`.
- Guard real-database tests in `tests/integration/real-db-*.test.ts` with `describe.skipIf(skipWithoutDb(...))`. They require `TEST_DATABASE_URL`.
- Add fast-check property tests for money and balance math (`tests/unit/payroll.test.ts`, `tests/unit/leave-balance.test.ts`).
- 104 unit test files read source files as text (`readFileSync` or `readFile(`). Search `tests/` for a filename before moving or renaming code.
- Maintain 90% line coverage on the 11 money and date modules checked by `scripts/check-coverage.ts`.
- Before finishing code changes, run `bun run typecheck`, `bun run typecheck:tests`, `bun run lint`, `bun run test:unit`, and `bun run build`.

## Formatting and commits

- Prettier rules live in `.prettierrc.json`: double quotes, semicolons, 2 spaces, trailing commas, and LF line endings.
- Use commit subjects in the form `type(scope): plain-English behavior` (for example, `fix(fnf): refuse settling your own exit`).
- Common types: `fix`, `feat`, `chore`, `test`, `docs`, `style`, `lint`. Common scopes: `payroll`, `fnf`, `leave`, `tax`, `db`, `security`.
- Commit with your GitHub noreply email rather than a work email so Vercel deploys are not blocked _(owner rule)_.
