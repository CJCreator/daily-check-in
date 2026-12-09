# CLAUDE.md — CheckInDaily

@AGENTS.md

Full map, risks and where to start: `ONBOARDING.md`.

## Stack (not Next.js)

- TanStack Start + Vite + Nitro on Vercel, React 19, Tailwind v4, Supabase, Bun 1.3.8. No `app/` dir, no edge functions. Routes follow `src/routes/README.md`.
- Never hand-edit `src/routeTree.gen.ts` or `src/integrations/supabase/types.ts` (both are generated).

## Where code goes (`src/lib/` suffixes)

- `<topic>.functions.ts`: `createServerFn` wrappers only. They ship to the browser, so import server code lazily: `await import("@/lib/<topic>.server")` (`src/lib/approvals.functions.ts:81`).
- `<topic>.server.ts`: server-only logic. Only these files may import `supabaseAdmin` at the top.
- `<topic>.queries.ts`: `queryOptions` that read with the browser client under row-level security (`src/lib/attendance.queries.ts`).
- `<topic>.ts`: pure helpers and types shared by both sides.
- UI goes in `src/features/<domain>/` (components PascalCase `.tsx`, hooks `useX.ts`); pages go in `src/routes/_authenticated/`.

## Server functions

- Always `.middleware([requireSupabaseAuth])` (`src/integrations/supabase/auth-middleware.ts:38`), then `.validator(...)`.
- Authorise with `requirePermission(context.supabase, perm, msg, employeeId?)` or `requireOrgPermission` for HR-only actions (`src/lib/authz.server.ts:29,61`). Do not copy the old `has_role` RPC style (`src/lib/bulk-salaries.functions.ts:83`).
- Money, payroll, F&F and role changes also call `requireTwoStepSession` (`src/lib/mfa.server.ts:14`).
- Prefer the user's client so the database enforces rules. If you must use `supabaseAdmin`, the permission check above is the only guard.
- DB errors: `throw dbError(error, "Plain-English message")` (`src/lib/user-message.ts:75`). Never return raw Postgres text.

## Client state and errors

- Query keys come from the `queryKeys` factory (`src/lib/queryKeys.ts:19`); don't add new literal keys. Defaults are in `src/router.tsx:9-12`.
- Mutations: `useMutation` + `useServerFn` inside a feature hook, then invalidate keys and toast with sonner.
- On errors call `toastError(err, fallback)` (`src/lib/friendly-error.ts:76`). Loading, empty and error states use `src/components/QueryState.tsx`.
- Search params are validated with `validateSearch` on the route (`src/routes/_authenticated/approvals.tsx`).

## India defaults

- Format money and dates only through `src/lib/format.ts` (`formatRupees` at :97; en-IN, `Asia/Kolkata`).
- "Today" or "this month" for business logic comes from `src/lib/timezone.ts` (IST), not `new Date()` local time.
- Money is rupees as numbers; round with `round2` (`src/lib/fnf.ts:135`).

## Styling

- Tailwind v4 tokens live in `src/styles.css` (class-based dark mode). Merge classes with `cn()` (`src/lib/utils.ts`). Variants use cva (`src/components/ui/button.tsx`).
- Keep 44px touch targets on mobile and visible focus rings (enforced by `tests/unit/a11y-focus-and-touch-targets.test.ts`).

## Database changes

- Add a new file `drizzle/migrations/NNNN_<name>.sql` (next free number after the highest; 0119 is reserved). **Never edit an applied migration.** The migrator hashes file bytes, so any edit re-runs it on production (`scripts/migrate-supabase.ts:86`).
- Every new table: enable RLS, no browser writes (see 0103), and permissions via `can()`. Update `src/lib/permissions.ts` together with `tests/unit/permissions-matrix.test.ts`.
- Code must work before its migration is applied (see `CLAIM_RULES_NOT_READY` in `src/lib/reimbursements.functions.ts`).
- Ignore drizzle-kit: `drizzle/schema.ts` is blank on purpose.

## Tests

- Unit: `tests/unit/<topic>.test.ts` using `bun:test`, importing `../../src/lib/...`. Use fast-check for money and leave invariants (`tests/unit/payroll*.test.ts`).
- DB rules: `tests/integration/real-db-<topic>.test.ts` using `asRole` / `skipWithoutDb` from `tests/fixtures/real-db.ts`. These need `TEST_DATABASE_URL` pointing at a throwaway Postgres, never the dev DB.
- Before saying done: `bun run typecheck`, `bun run test:unit`, `bun run build`.

## Commits

- Lower-case prefix, optional scope, imperative: `fix(payroll): …`, `build(w4-gratuity): …`, `feat(…)`, `chore: …`, `test: …` (most common in `git log`: build, fix, chore). `swarm(…)`, `integrate:` and `merge: lint bucket` come from agent batch runs; don't imitate them for normal work.
- Owner rule (not enforced in code): commit as `CJCreator` with the GitHub noreply email; the work email blocks Vercel deploys.
