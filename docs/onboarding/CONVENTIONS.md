# Conventions for working in this repo

Rules a coding agent should follow, taken from what the code actually does (checked 2026-12-09
at `1fb19ab`). Each rule cites an example. Where the code is inconsistent, the rule names the
newer pattern to use. Read `AGENTS.md` first; its deploy and migration rules override this file.

## Ground rules

- `main` deploys straight to production. Never push to it directly, never rewrite pushed history.
- The database changes only when someone runs `bun run db:migrate:prod`. Code must work both before
  and after its migration runs.
- Leave types, attendance codes, leave rules, salary rules and approval chains are **data that HR
  edits in the app**. Do not hard-code short codes like `"CL"`; read `payroll_treatment` or a rule
  column instead (`src/lib/attendance.ts:14-19`, `src/lib/today-roster.ts:30-36`).
- Never edit generated files: `src/routeTree.gen.ts`, `src/integrations/supabase/types.ts`.

## Where code goes

- `src/lib/` is flat, files in kebab-case. Split by where it runs:
  - `x.ts`: pure logic, no I/O, safe on both sides (`src/lib/payroll.ts`, `src/lib/attendance.ts`).
  - `x.server.ts`: server-only, may use the service-role client (`src/lib/leave-balance.server.ts`).
  - `x.functions.ts`: server functions the browser calls (`src/lib/codes.functions.ts`).
  - `x.queries.ts`: browser read queries (`src/lib/attendance.queries.ts:12`).
- UI for an area goes in `src/features/<area>/` (`components/`, `hooks/useX.ts`); shared UI in
  `src/components/`; primitives in `src/components/ui/` (shadcn, kebab-case files).
- Pages are files under `src/routes/_authenticated/`. Add a nav entry in `NAV_ROUTES`
  (`src/lib/nav.ts:106`); the same list drives the role guard.

## Server functions

Shape (example `src/lib/codes.functions.ts:43-56`):

```ts
export const saveThing = createServerFn({ method: "POST" })   // GET for reads, POST for writes
  .middleware([requireSupabaseAuth])
  .validator((input: z.infer<typeof schema>) => schema.parse(input))
  .handler(async ({ data, context }) => {
    await requirePermission(context.supabase, "policies.manage", "Only HR / Admin can ...");
    const db = await admin();          // service-role client, loaded inside the handler
    ...
  });
```

- Use `.validator(...)` (167 uses), not `.inputValidator`. Shared field rules: `src/lib/validation.ts:12-30`.
- Name functions verb-first with no suffix (`saveAttendanceCode`, `listCompanyHolidays`). The `...Fn`
  suffix is a minority style; don't spread it.
- **Check permission before doing anything**, with the user's client:
  `requirePermission(supabase, key, message, employeeId?)` or `requireOrgPermission` for company-wide
  HR actions (`src/lib/authz.server.ts:29,61`). The database decides; the helpers fail closed.
- After the check, do the work with the service-role client, which **bypasses row-level security**.
  Load it with a dynamic import inside the handler (`src/lib/data-request.functions.ts:73-76`).
  `*.functions.ts` files must not statically import `*.server.ts` modules other than `authz.server`;
  ESLint enforces this (`eslint.config.js`).
- Sensitive money, role and bank actions for HR/Admin also need two-step sign-in:
  `requireTwoStepSession` (`src/lib/mfa.server.ts:25`). Database functions that move money check it
  too (`drizzle/migrations/0141_require_aal2_sensitive_rpcs.sql:36-61`).
- Browsers never write to tables. Reads may go direct to Supabase under row-level security from
  `*.queries.ts`; every write is a server function or a `SECURITY DEFINER` database function.

## Errors and audit

- Throw only fixed, user-safe text: `throw new Error("Short code is required.")` or
  `throw dbError(error, "Could not update attendance codes.")` (`src/lib/codes.functions.ts:59,117-118`).
  Never rethrow a raw database message; ESLint blocks it in `src/lib/**`.
- In the browser, prefer `toastError` from `src/lib/friendly-error.ts:76` (newer) over
  `toast.error(e.message)` (older, still common).
- Audit every change to pay, roles, bank, tax or policy with `recordCriticalAudit` (the action fails if
  the audit write fails); use `recordRoutineAudit` for the rest (`src/lib/audit-events.server.ts`).
  `tests/unit/audit-coverage.test.ts` scans the source for these calls.

## Data fetching and state

- TanStack Query for all server state; no route loaders. Shared reads are `queryOptions` exports
  (`codesQuery`, `src/lib/attendance.queries.ts:12`).
- Use the key factory and cache times in `src/lib/queryKeys.ts` for new code (the inline
  `queryKey: [...]` arrays are older).
- After a write, invalidate by prefix (`src/components/leave/LeaveRequestSheet.tsx:214-216`).
- Search params are validated with a hand-written `validateSearch` (`src/routes/_authenticated/approvals.tsx:50`).

## Money, dates, locale

- "Today", months and years come from IST helpers in `src/lib/timezone.ts` (`getTodayInIst`). Dates are
  `YYYY-MM-DD` strings. Don't derive a calendar day from `new Date()`.
- Show rupees with `formatRupees` from `src/lib/format.ts:97`; dates with `formatDateIst` and friends
  from the same file.

## Database migrations

- New file: `drizzle/migrations/NNNN_snake_case.sql`, next number **0145**. Write SQL by hand; the
  Drizzle schema and snapshots are not used (`drizzle/schema.ts` is a stub).
- **Never edit a migration that may have run anywhere.** The runner recognises applied files by a hash
  of their contents, so an edited file runs again (`scripts/migrate-supabase.ts:84-95`). Fix forward
  with a new file.
- Each file runs in one transaction (`scripts/migrate-supabase.ts:128-134`), so no
  `CREATE INDEX CONCURRENTLY`.
- Make it safe to re-run (`IF NOT EXISTS`, `CREATE OR REPLACE`). Enable row-level security on every new
  table and grant only what the browser must read.
- When replacing `transition_request` or another big function, start from its **latest** body
  (currently `0141_require_aal2_sensitive_rpcs.sql:291`), or you silently drop later fixes.
- Code must cope with the migration not being applied yet. House pattern: detect the missing table or
  column and return a friendly "ask the admin to apply update NNNN" state
  (`src/lib/data-request.functions.ts:28-29`, `src/lib/codes.functions.ts:38-40`).
- Generated types are stale; new tables are used with narrow local types or casts. Don't hand-edit
  `types.ts`.

## Styling

- Tailwind v4, configured in CSS (`src/styles.css`, `@theme inline`), class-based dark mode.
- Merge classes with `cn()` from `src/lib/utils.ts`; variants with `cva`.
- Design tokens, component mapping and Figma → code rules: `docs/design-system/FIGMA-RULES.md`
  (audit and plan: `docs/design-system/AUDIT.md`).
- Accessibility is tested: announce results through `LiveAnnouncer`
  (`src/components/LiveAnnouncer.tsx`), keep touch targets and focus rings
  (`tests/unit/a11y-focus-and-touch-targets.test.ts`).

## Tests

- Unit tests: `tests/unit/<kebab-name>.test.ts`, run with `bun test`. They use the in-memory fake
  database `tests/fixtures/test-db.ts` with `tests/fixtures/seed.ts` and `tests/fixtures/auth-fixtures.ts`.
- Real-database tests: `tests/integration/real-db-*.test.ts`, guarded with
  `describe.skipIf(skipWithoutDb(...))`; they need `TEST_DATABASE_URL`.
- Money logic uses property tests with fast-check (`tests/unit/payroll.test.ts`, `tests/unit/leave-balance.test.ts`).
- Many tests read source files and assert on text (56 files in `tests/unit` do). Moving or renaming
  code can fail them; search `tests/` for the file name before moving anything.
- Coverage gate: 90% lines on 11 money and date modules (`scripts/check-coverage.ts`).
- Before calling work done: `bun run typecheck`, `bun run typecheck:tests`, `bun run lint`,
  `bun run test:unit`, `bun run build`.

## Formatting and commits

- Prettier: double quotes, semicolons, 2 spaces, trailing commas, LF (`.prettierrc.json`).
- Commit subjects: `type(scope): plain-English behaviour`, lower case, e.g.
  `fix(fnf): refuse settling your own exit`. Types in use: fix, feat, chore, test, docs, style, lint.
  Scopes are areas: payroll, fnf, leave, tax, db, security.
- Commit as the GitHub noreply identity, not a work email (work email blocks Vercel deploys)
  _(owner rule, local memory)_.
