# REM-007: Testable-handler extraction pattern and shared server utilities

Status: design memo (no source changes). Findings: SRV-44, SRV-36, SRV-33, SRV-22.
Architecture basis: `docs/repository-audit/ARCHITECTURE_RECOMMENDATIONS.md` section 3.3 (handler extraction), with the 3.8 server-only boundary.

All line references are to the tree at `src/` as of this branch (identical on `rem/integration-0`).

## 1. Current state (evidence)

### 1.1 `admin()` is defined 24 times

`git grep "^async function admin("` returns 24 definitions in `src/lib`. They fall into three groups.

| Group | Count | Example | Behaviour |
|---|---|---|---|
| Plain, returns `supabaseAdmin` | 21 | `src/lib/company.functions.ts:9-12`, `src/lib/fnf.functions.ts:38-41` | Dynamic import of `client.server`. Fails fast because `src/integrations/supabase/client.server.ts:41-50` throws when `SUPABASE_URL` or `SUPABASE_SERVICE_ROLE_KEY` is missing. |
| Plain, typed `Promise<any>` | 3 | `src/lib/audit-log.functions.ts:22`, `src/lib/go-live.functions.ts:36`, `src/lib/retention.functions.ts:14` | Same body as above, untyped return. |
| Fallback variant | 3 | `src/lib/approvals.functions.ts:51-65`, `src/lib/holidays.functions.ts:16-30`, `src/lib/worktime.functions.ts:16-30` | Accepts a `fallback` client and returns it silently when env is missing or the import throws (`if (fallback) return fallback;`). |

SRV-36 is therefore confirmed only for the fallback group. The other 21 plain copies already fail fast; the finding's "admin() silently downgrades" applies to 3 files.

The fallback is passed the caller's RLS client at:
- `src/lib/approvals.functions.ts:146`, `:864`
- `src/lib/holidays.functions.ts:369`, `:491`
- `src/lib/worktime.functions.ts:366`, `:389`, `:404`, `:419`

Consequence: in an environment without the service key, writes in these handlers run through the user's RLS client and fail with RLS errors (or succeed partially), which is the symptom SRV-36 describes. The "partially succeed" part is not verified in this memo.

The fallback exists as a test seam. `src/lib/holidays.functions.ts:12-15` says so explicitly, and `tests/unit/f40-optional-holiday.test.ts:31-37` sets `context.supabase` to the in-memory client. `tests/fixtures/isolate-env.ts:4-13` deletes `SUPABASE_SERVICE_ROLE_KEY` and `SUPABASE_URL` so the tests never reach the live backend, and `bunfig.toml:11` preloads it. Removing the fallback therefore requires changing the test seam, not only the helper.

### 1.2 `fetchAll` is defined in three places

- Canonical, environment-agnostic: `src/lib/fetch-all.ts:21-41` (100,000-page guard, `FETCH_ALL_PAGE_SIZE = 1000` at `:19`).
- Server re-export: `src/lib/fetch-all.server.ts:8`.
- Local copy: `src/lib/balances-import.server.ts:52-68` (`PAGE = 1000`, no page guard, throws `new Error(error.message)`).
- Similar local helper: `src/lib/go-live.functions.ts:42` (`all<T>()`), not diffed in this memo.

SRV-44 says "fetchAll x3". Confirmed in substance: two explicit `fetchAll` definitions plus one `all()` helper.

### 1.3 Raw database errors reach the client (SRV-33)

No `dbError` helper exists (`git grep dbError` is empty).

- `throw new Error(<x>.message)`: 201 sites in `src/lib`. The finding says 202; the count has drifted by one.
- Bare rethrow of the PostgREST error object: 55 sites (`throw error;`, `throw eventErr;`, and similar). The finding says 16. Examples: `src/lib/approvals.functions.ts:397` (`throw eventErr`), `:418` (`throw entryErr`), `:1201` (`throw error`). A thrown plain object is not an `Error`, so its serialization across the server-function boundary is not guaranteed to carry `message` alone.
- Ad-hoc code handling already exists and would move into the helper: `src/lib/payroll.functions.ts:374` (`23P01`/`23505`), `src/lib/assets.functions.ts:210` (`23505`), `src/lib/approvals.functions.ts:1781` (`23505` swallowed), `src/lib/leave-balance.server.ts:334` and `:676`.

### 1.4 Validation (SRV-22)

- 11 of 37 `src/lib/*.functions.ts` import zod (`git grep -l 'from "zod"'`). The finding says 11/40; the count is stable and the total has shrunk.
- Shared helper already exists: `src/lib/validation.ts:10-28` (`fields`, with `requiredText` at `:23`) and `:34-43` (`parseInput(schema)`, which throws the first zod issue's message, so the UI keeps showing `error.message`).
- Hand-rolled example: `src/lib/employee.functions.ts:41-56` (input type) with checks only for name, email, join date, DOB and tax regime (`:61-89`). Name is capped at 100 (`:61`). `current_address`, `permanent_address`, `emergency_contact_name`, `emergency_contact_phone`, `bank_account_holder_name`, `bank_account_number`, `bank_ifsc` are not length-checked in the body.
- `src/lib/company.functions.ts:98-110` coerces each field with `String(...).trim()` and has no `max(` anywhere in the file.

SRV-22 confirmed for the free-text fields listed above.

### 1.5 God handlers (SRV-44)

- `calculatePayrollRun`: `src/lib/payroll.functions.ts:503-1050`, about 548 lines (finding: about 550). Confirmed.
- `batchOverrideAttendanceEntries`: `src/lib/approvals.functions.ts:1284-1635`, about 352 lines (finding: about 350). Confirmed.
- `finalizeAndSettleFnfCore`: `src/lib/fnf.functions.ts:999-1226`, about 228 lines (finding: about 300). Partly confirmed; size is smaller than stated.

### 1.6 Existing precedent for dependency injection

Ten exported `*Core` functions already exist (for example `src/lib/holidays.functions.ts:362` `claimOptionalHolidayCore`, `:484` `getMyOptionalHolidayClaimsCore`, `src/lib/fnf.functions.ts:613` `calculateFnfDraftCore`, `:999` `finalizeAndSettleFnfCore(db, settlementId, actorUserId?, userDb = db)`). `src/lib/worktime.functions.ts:86` `checkInWorkSessionCore(db: any, employee, mode)` already takes the client as its first argument. The pattern is in use; the problem is that the client is sometimes passed in and sometimes looked up via `admin(...)` inside the Core.

### 1.7 Boundary conflict between the architecture document and REM-051

- `ARCHITECTURE_RECOMMENDATIONS.md` 3.3 proposes `*.server.ts` modules exporting `doX(db, actor, input)`, called from `*.functions.ts`.
- 3.8 and REM-051 require lint to forbid static `*.functions.ts -> *.server.ts` imports (only `authz.server` allowed).

These two cannot both hold if the Core lives in a `.server.ts` file. Decision D1 resolves it.

### 1.8 Test environment facts relevant to the recipe

- `tests/fixtures/real-db.ts:43` `asRole(role, fn(tx, fixture), options)` gives the callback a raw `postgres.js` transaction (`tx`), not a supabase-js client. It is useful for SQL, grants and RLS, and for producing genuine SQLSTATE codes. It cannot drive a Core that expects a supabase-js-shaped `db`.
- `tests/fixtures/test-db.ts` provides `InMemoryTestDatabase` with `createClient()`, used by `tests/unit/f40-optional-holiday.test.ts:36-38`.
- Scripts: `package.json` `test:unit` = `bun test tests/unit`, `test:integration` = `bun test tests/integration` (skipped without `TEST_DATABASE_URL`).

## 2. Design

| # | Element | Chosen option | One-line rationale |
|---|---|---|---|
| D1 | Location of extracted Core functions | Plain modules `src/lib/<domain>-core.ts`: no `.server` or `.functions` suffix, no env reads, no imports of `client.server`. The `*.functions.ts` file keeps only the `createServerFn` wrapper. | Keeps unit tests free of env, avoids the `.functions -> .server` lint conflict in 1.7, and matches REM-084's "pure helpers in plain modules". |
| D2 | Dependency injection | `doX(db, actor, input)`: database client is the first argument, typed as the minimal `from`-shaped interface the Core uses. No `fallback` parameter anywhere. | Removes the SRV-36 seam while keeping in-memory tests; follows the existing `checkInWorkSessionCore(db, ...)` precedent. |
| D3 | `admin()` | One definition in `src/lib/server-utils.server.ts` with no arguments. It does not catch, does not fall back, and lets the `client.server.ts:41-50` error propagate. Wrappers call it by dynamic import inside the handler, as the 21 plain copies do today. | One fail-fast helper removes 24 copies; dynamic import keeps the static-import lint rule satisfiable. |
| D4 | `fetchAll` | Canonical implementation stays in `src/lib/fetch-all.ts`. `server-utils.server.ts` re-exports it. Delete the local copy at `balances-import.server.ts:52-68`. Replace `go-live.functions.ts` `all()` after diffing. | One page guard (100,000) and one error path; `fetch-all.server.ts` remains valid for existing dynamic imports. |
| D5 | `dbError()` | Plain module `src/lib/db-error.ts` (no env, usable from Core modules and tests), re-exported from `server-utils.server.ts`. Signature below. | Core modules cannot import `.server` files, so the helper must be plain. |
| D6 | Validation convention | Keep `parseInput(schema)` in `src/lib/validation.ts:34-43`. Add `fields.text(label, max)` next to `fields.requiredText` (`:23-27`). Migrate hand-rolled validators per touched file. | Reuses the existing helper and its `error.message` contract; avoids a big-bang rewrite. |
| D7 | Error-throwing rule | Server functions throw only `new Error(<fixed string>)` or the result of `dbError(...)`. A bare `throw <dbError object>` is forbidden. Enforced later by lint (REM-051/052), not by this task. | Closes the 55 bare-throw sites and the 201 raw-message sites over time. |
| D8 | Migration order | Follow architecture 3.3 (`fnf`, `payroll`, `approvals`, `reimbursements`, `access`, then as touched). The first extraction is `getMyOptionalHolidayClaimsCore` (smallest, already injected). | Smallest change with the most evidence of behaviour; the pattern is proven before large files. |

### 2.1 API of `src/lib/server-utils.server.ts`

```ts
// src/lib/server-utils.server.ts  (the only module that imports client.server, dynamically)
export type AdminClient = Awaited<
  typeof import("@/integrations/supabase/client.server")
>["supabaseAdmin"];

/** Service-role client. No arguments, no fallback. Throws the client.server error when env is missing. */
export async function admin(): Promise<AdminClient> {
  const mod = await import("@/integrations/supabase/client.server");
  return mod.supabaseAdmin;
}

/** Re-export of the plain implementation (page size 1000, 100,000-page guard). */
export { fetchAll, FETCH_ALL_PAGE_SIZE } from "@/lib/fetch-all";

/** Re-export of the plain error mapper. */
export { dbError } from "@/lib/db-error";
```

```ts
// src/lib/db-error.ts  (plain)
type PgLikeError = { code?: string | null; message?: string | null } | null | undefined;

/**
 * Returns an Error whose message is safe to show a user. The raw code and message go to
 * console.error on the server only. Never includes table, column or constraint names.
 */
export function dbError(error: PgLikeError, fallback: string): Error;
```

Initial code map (copy is a proposal and needs review):

| SQLSTATE / code | User message |
|---|---|
| `23505` | "This record already exists." |
| `23P01` | "This conflicts with an existing record." |
| `23503` | "This record is linked to other data and cannot be changed." |
| `42501` | "You are not allowed to do this." |
| `PGRST116` | "Not found." |
| anything else | `fallback` |

### 2.2 Before and after: `getMyOptionalHolidayClaimsCore`

Chosen as the example because it is small (about 32 lines), already takes a `context` object, and has an existing unit test.

Before, `src/lib/holidays.functions.ts:484-515`:

```ts
export async function getMyOptionalHolidayClaimsCore({
  year,
  context,
}: {
  year: number;
  context: { supabase?: any; userId: string };
}) {
  const db = await admin(context.supabase);   // falls back to the RLS client when env is missing (SRV-36)
  const quota = await resolveOptionalHolidayQuota(db);
  // ... employee lookup by context.userId, leave_requests filter by emp.id ...
  return { claimedDates, remainingQuota };
}
```

Wrapper, `src/lib/holidays.functions.ts:518-525`: `.handler(async ({ data, context }) => getMyOptionalHolidayClaimsCore({ year: data.year, context }))`.

After, `src/lib/holidays-core.ts` (plain):

```ts
export async function getMyOptionalHolidayClaimsCore(
  db: HolidayDb,
  { year, userId }: { year: number; userId: string },
) {
  const quota = await resolveOptionalHolidayQuota(db);
  // ... same body; employee lookup uses userId ...
  return { claimedDates, remainingQuota };
}
```

After, wrapper in `src/lib/holidays.functions.ts`:

```ts
.handler(async ({ data, context }) => {
  const { admin } = await import("@/lib/server-utils.server");
  return getMyOptionalHolidayClaimsCore(await admin(), { year: data.year, userId: context.userId });
})
```

Behaviour note: this function already filters `employees` by `user_id = context.userId` and `leave_requests` by `employee_id`, so the explicit filters are unchanged. The only difference is which client runs them when the service key is missing, and in that case the new code fails instead of running on the RLS client. When the key is present (the only configuration in which `client.server.ts` does not throw), the client is the same service client as before. Each later extraction must repeat this check: the caller's RLS client is never a valid substitute for the service client unless the Core is proven to depend only on rows the user may read.

### 2.3 Test recipe

1. Unit tests (`bun test tests/unit`). Use `InMemoryTestDatabase` and pass the client directly to the Core, as `tests/unit/f40-optional-holiday.test.ts:36-38` already does:
   ```ts
   const db = new InMemoryTestDatabase();
   await seedDatabase(db);
   const client = db.createClient();
   const out = await getMyOptionalHolidayClaimsCore(client, { year: 2026, userId: TEST_IDS.users.employee });
   ```
   No env is needed; `tests/fixtures/isolate-env.ts` keeps the live backend off.
2. `dbError` tests (plain unit tests): pass literal `{ code: "23505", message: "duplicate key value violates unique constraint \"x\"" }` and assert that the returned message contains neither `x` nor `duplicate key`.
3. Real-SQLSTATE tests (`tests/integration`, `describe.skipIf(!testDbUrl)`): use `asRole` from `tests/fixtures/real-db.ts:43`. Inside the callback, run a statement that violates a constraint on `tx` and feed the caught error to `dbError`:
   ```ts
   await asRole("service_role", async (tx) => {
     try { await tx`insert into ... values (...) on conflict do nothing`; /* duplicate insert */ }
     catch (e) { expect(dbError(e as any, "fallback").message).toBe("This record already exists."); }
   });
   ```
   Note: `tx` is raw SQL, not supabase-js. Core functions that need a supabase-js-shaped `db` cannot be exercised against real Postgres with the current fixtures (see NEW-REM-007-1).

## 3. Acceptance check (against the spec)

- Pattern doc with before/after example using one existing small function: met, section 2.2.
- API of `src/lib/server-utils.server.ts` (`admin`, `fetchAll`, `dbError`) specified: met, section 2.1. `dbError` is defined in `src/lib/db-error.ts` and re-exported.
- Test recipe using `tests/fixtures/real-db.ts`: met, section 2.3, with the limitation noted.

## 4. Changes required in later tasks (not done here)

- Remove the `fallback` parameter and its callers (section 1.1 list), and update `holidays.functions.ts:12-15`, `tests/fixtures/isolate-env.ts:4-13` and the two unit tests that depend on the seam (`tests/unit/f40-optional-holiday.test.ts`, `tests/unit/work-sessions.test.ts`).
- Delete `balances-import.server.ts:52-68`; diff and replace `go-live.functions.ts:42`.
- Add lint rule: no bare `throw` of non-`Error` values in `src/lib/*.functions.ts` (REM-051/052).
- Migrate `*.functions.ts` to `doX(db, actor, input)` in the order in D8.

## 5. Risks

- Without the Core/wrapper split, the 3.3 pattern collides with the 3.8 lint rule (section 1.7). D1 resolves this only if Core modules are kept free of `.server` imports.
- Dynamic `import()` of `server-utils.server` from a `*.functions.ts` wrapper must be treated as allowed by REM-051; the rule should target static imports only. Otherwise every wrapper is blocked.
- Copy in the `dbError` map is user-facing and needs product review.
- Finding counts drifted (SRV-33 202 vs 201 and 16 vs 55; SRV-44 `fnf` about 300 vs 228). Use the counts in this memo.

## 6. New issues

- NEW-REM-007-1: No supabase-js-shaped client runs against real Postgres in tests. `tests/fixtures/real-db.ts:43` exposes only raw `postgres.js`, so Core functions that need a `db` can only be tested in memory. Relates to SRV-36 and SRV-44.
- NEW-REM-007-2: 55 bare `throw <PostgREST error>` sites (e.g. `src/lib/approvals.functions.ts:397`, `:418`, `:1201`) throw non-`Error` objects. Relates to SRV-33.
- NEW-REM-007-3: `admin()` returns `Promise<any>` in three plain copies (`src/lib/audit-log.functions.ts:22`, `src/lib/go-live.functions.ts:36`, `src/lib/retention.functions.ts:14`), so the database client loses its type in those modules. Relates to SRV-44 and REM-082.
- NEW-REM-007-4: `client.server.ts:41-50` error text says "Connect Supabase in Lovable Cloud", which is a developer message surfaced through `admin()` once the fallback is removed. Its user-facing exposure should be checked. Relates to SRV-36.
