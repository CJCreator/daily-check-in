# REM-007: Testable-handler extraction pattern and shared server utilities

Status: design memo (no source changes), revised after independent review. Findings: SRV-44, SRV-36, SRV-33, SRV-22.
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

The fallback exists as a test seam. `src/lib/holidays.functions.ts:12-15` says so explicitly, and `tests/unit/f40-optional-holiday.test.ts:40-41` sets the in-memory client (`client = db.createClient()` at `:40`, `context.supabase = client` at `:41`). `tests/fixtures/isolate-env.ts:4-13` deletes `SUPABASE_SERVICE_ROLE_KEY` and `SUPABASE_URL` so the tests never reach the live backend, and `bunfig.toml:11` preloads it. Removing the fallback therefore requires changing the test seam, not only the helper.

### 1.2 `fetchAll` is defined in three places

- Canonical, environment-agnostic: `src/lib/fetch-all.ts:21-41` (100,000-page guard, `FETCH_ALL_PAGE_SIZE = 1000` at `:19`).
- Server re-export: `src/lib/fetch-all.server.ts:8`.
- Local copy: `src/lib/balances-import.server.ts:52-68` (`PAGE = 1000`, no page guard, throws `new Error(error.message)`).
- Similar local helper: `src/lib/go-live.functions.ts:42` (`all<T>()`), not diffed in this memo.

SRV-44 says "fetchAll x3". Confirmed in substance: two explicit `fetchAll` definitions plus one `all()` helper.

### 1.3 Raw database errors reach the client (SRV-33)

No `dbError` helper exists under `src/`: `git grep -n dbError -- src` is empty. The name does appear in docs (for example `docs/repository-audit/ARCHITECTURE_RECOMMENDATIONS.md` and the files under `docs/remediation-plan/`), so the statement is true only for source code.

- `throw new Error(<x>.message)`: 201 sites in `src/lib`. The finding says 202; the count has drifted by one.
- Bare rethrow of the PostgREST error object: 55 sites (`throw error;`, `throw eventErr;`, and similar). The finding says 16. Examples: `src/lib/approvals.functions.ts:397` (`throw eventErr`), `:418` (`throw entryErr`), `:1201` (`throw error`). A thrown plain object is not an `Error`, so its serialization across the server-function boundary is not guaranteed to carry `message` alone.
- Ad-hoc code handling already exists and would move into the helper: `src/lib/payroll.functions.ts:374` (`23P01`/`23505`), `src/lib/assets.functions.ts:210` (`23505`), `src/lib/approvals.functions.ts:1781` (`23505` swallowed), `src/lib/leave-balance.server.ts:334` and `:676`.

### 1.4 Validation (SRV-22)

- 11 of 38 `src/lib/*.functions.ts` files import zod (`git grep -l 'from "zod"'`). The finding says 11/40; the count is stable and the total has shrunk.
- Shared helper already exists: `src/lib/validation.ts:10-28` (`fields`, with `requiredText` at `:23`) and `:34-43` (`parseInput(schema)`, which throws the first zod issue's message, so the UI keeps showing `error.message`).
- Hand-rolled example: `src/lib/employee.functions.ts:41-56` (input type) with checks only for name, email, join date, DOB and tax regime (`:61-89`). Name is capped at 100 (`:61`). `current_address`, `permanent_address`, `emergency_contact_name`, `emergency_contact_phone`, `bank_account_holder_name`, `bank_account_number`, `bank_ifsc` are not length-checked in the body.
- `src/lib/company.functions.ts:98-110` coerces each field with `String(...).trim()` and has no `max(` anywhere in the file.

SRV-22 confirmed for the free-text fields listed above.

### 1.5 God handlers (SRV-44)

- `calculatePayrollRun`: `src/lib/payroll.functions.ts:503-1050`, about 548 lines (finding: about 550). Confirmed.
- `batchOverrideAttendanceEntries`: `src/lib/approvals.functions.ts:1284-1634`, 351 lines (finding: about 350). Confirmed. The batch ends at line 1634; `punchAttendance` starts at 1636.
- `finalizeAndSettleFnfCore`: `src/lib/fnf.functions.ts:752-994`, 243 lines (finding: about 300). Partly confirmed; the function is smaller than the finding states. `renderRelievingLetterPdf` (`:1226`) is a separate export and is not part of this function.

### 1.6 Existing precedent for dependency injection

Ten exported `*Core` functions already exist (for example `src/lib/holidays.functions.ts:362` `claimOptionalHolidayCore`, `:484` `getMyOptionalHolidayClaimsCore`, `src/lib/fnf.server.ts:91` `calculateFnfDraftCore`, `src/lib/fnf.functions.ts:752` `finalizeAndSettleFnfCore(db, settlementId, actorUserId?, userDb = db)`). `src/lib/worktime.functions.ts:86` `checkInWorkSessionCore(db: any, employee, mode)` already takes the client as its first argument. The pattern is in use; the problem is that the client is sometimes passed in and sometimes looked up via `admin(...)` inside the Core.

`calculateFnfDraftCore` is not in `fnf.functions.ts`. It lives in `src/lib/fnf.server.ts:91`, and `fnf.functions.ts` imports it statically (`src/lib/fnf.functions.ts:16-19`) and re-exports it (`:22`). `fnf.server.ts` is therefore the closest existing precedent for the extraction: a `.server` module of Cores (`calculateFnfDraftCore`, `upsertOffboardingSettlementCore`), imported statically by the `*.functions.ts` file. `tests/unit/fnf-finalize-recompute.test.ts` imports `upsertOffboardingSettlementCore` directly from `@/lib/fnf.server`. The visible imports of `fnf.server.ts` do not include `client.server`, so the file does not read env. This precedent is relevant to D1 (section 2): it shows a `.server` Core module can be env-free and unit-testable, and it already contains the static import that REM-051 would forbid.

### 1.7 Boundary conflict between the architecture document and REM-051

- `ARCHITECTURE_RECOMMENDATIONS.md` 3.3 proposes `*.server.ts` modules exporting `doX(db, actor, input)`, called from `*.functions.ts`.
- `ARCHITECTURE_RECOMMENDATIONS.md` 3.8 proposes ESLint `no-restricted-imports` for `*.functions.ts → *.server.ts` (allow `authz.server`). As written, 3.8 does not limit this to static imports.
- REM-051 (`docs/remediation-plan/AGENT_TASK_ASSIGNMENTS.md:3619`) narrows the acceptance criterion to "a new static `*.functions.ts -> *.server.ts` import (authz.server allowed)".
- Section 5 of this memo treats a dynamic `import()` from a wrapper as allowed.

Read literally, 3.3 and 3.8 conflict. The conflict is not forced to resolve in favour of D1: under REM-051 as written, a `.server.ts` Core reached from a wrapper by dynamic import is allowed. D1 is a design choice, made for the reasons in section 2. Not verified: whether the ESLint rule chosen for REM-051 also matches `import()` expressions. If it does, dynamic import is blocked too and D1 becomes necessary.

### 1.8 Test environment facts relevant to the recipe

- `tests/fixtures/real-db.ts:43` `asRole(role, fn(tx, fixture), options)` gives the callback a raw `postgres.js` transaction (`tx`), not a supabase-js client. It is useful for SQL, grants and RLS, and for producing genuine SQLSTATE codes. It cannot drive a Core that expects a supabase-js-shaped `db`.
- `tests/fixtures/test-db.ts:318` provides `InMemoryTestDatabase.createClient()`, used by `tests/unit/f40-optional-holiday.test.ts:38-41`.
- Scripts: `package.json` `test:unit` = `bun test tests/unit`, `test:integration` = `bun test tests/integration` (skipped without `TEST_DATABASE_URL`).

## 2. Design

| # | Element | Chosen option | One-line rationale |
|---|---|---|---|
| D1 | Location of extracted Core functions | Plain modules `src/lib/<domain>-core.ts`: no `.server` or `.functions` suffix, no env reads, no imports of `client.server`. The `*.functions.ts` file keeps only the `createServerFn` wrapper. | Keeps Cores free of env and of the server-only boundary, so unit tests import them with no special setup and the lint rule can be a simple static ban. Not forced by REM-051 (section 1.7). Relation to the `fnf.server.ts` precedent (section 1.6): D1 would move `calculateFnfDraftCore` and `upsertOffboardingSettlementCore` to plain modules, or exempt `fnf.server.ts` until REM-051 lands. The `.server` suffix alone does not read env (`fnf.server.ts` shows this), so the env argument is a convention rather than a technical necessity. In the spirit of REM-084 (move helpers to plain modules), though REM-084 targets dynamic-import cycles. |
| D2 | Dependency injection | `doX(db, input)`: database client is the first argument, typed as the minimal `from`-shaped interface the Core uses (for example `Pick<AdminClient, "from">`, as `finalizeAndSettleFnfCore` does at `fnf.functions.ts:752-758`). The actor's id travels in `input` (`userId` in 2.2). No `fallback` parameter anywhere. | Removes the SRV-36 seam while keeping in-memory tests; follows the existing `checkInWorkSessionCore(db, ...)` precedent. Architecture 3.3 writes `doX(db, actor, input)`; this memo deviates to `doX(db, input)`. `finalizeAndSettleFnfCore`'s `(db, settlementId, actorUserId?, userDb)` is an existing variant and is not changed here. |
| D3 | `admin()` | One definition in `src/lib/server-utils.server.ts` with no arguments. It does not catch, does not fall back, and lets the `client.server.ts:41-50` error propagate. Wrappers call it by dynamic import inside the handler, as the 21 plain copies do today. | One fail-fast helper removes 24 copies. Plan, not fact: the dynamic import keeps the lint rule satisfiable only once REM-051 lands with a static-only rule, which is not yet true (section 1.7). |
| D4 | `fetchAll` | Canonical implementation stays in `src/lib/fetch-all.ts`. `server-utils.server.ts` re-exports it. Delete the local copy at `balances-import.server.ts:52-68`. Replace `go-live.functions.ts` `all()` after diffing. | One page guard (100,000) and one error path; `fetch-all.server.ts` remains valid for existing dynamic imports. |
| D5 | `dbError()` | Plain module `src/lib/db-error.ts` (no env, usable from Core modules and tests), re-exported from `server-utils.server.ts`. Signature below. | Core modules cannot import `.server` files, so the helper must be plain. |
| D6 | Validation convention | Keep `parseInput(schema)` in `src/lib/validation.ts:34-43`. Add `fields.text(label, max)` next to `fields.requiredText` (`:23-27`). Migrate hand-rolled validators per touched file. | Reuses the existing helper and its `error.message` contract; avoids a big-bang rewrite. |
| D7 | Error-throwing rule | Server functions throw only `new Error(<fixed string>)` or the result of `dbError(...)`. A bare `throw <dbError object>` is forbidden. Enforced later by lint (REM-051/052), not by this task. | Closes the 55 bare-throw sites and the 201 raw-message sites over time. |
| D8 | Migration order | Follow architecture 3.3 order (`fnf`, `payroll`, `approvals`, `reimbursements`, `access`, then as touched). The pilot is `getMyOptionalHolidayClaimsCore`, which is outside the 3.3 order. It is small (about 33 lines, `holidays.functions.ts:484-516`), but its signature changes: it takes `context` and calls `admin(context.supabase)` internally (section 2.2). | Smallest change with the most evidence of behaviour; the pattern is proven before large files. |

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

Chosen as the example because it is small (about 33 lines, 484-516), already takes a `context` object, and has an existing unit test.

Before, `src/lib/holidays.functions.ts:484-516`:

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

After, illustrative. The sketch is not compilable as written. Required before it compiles:
- Move `OPTIONAL_HOLIDAY_CLAIM_PREFIX` (`holidays.functions.ts:321`), `isOptionalHolidayClaimNote` (`:327`) and `resolveOptionalHolidayQuota` (`:336`) into `holidays-core.ts`, or export them from it. All three are module-private today, and `isOptionalHolidayClaimNote` depends on the prefix constant.
- Define `HolidayDb`. It does not exist anywhere. The local `AdminClient` alias (`holidays.functions.ts:8-9`) is not exported. The sketch uses a structural type so `holidays-core.ts` has no import of `client.server`.
- Remove the local `admin` helper (`holidays.functions.ts:16-30`) in the same change, or the wrapper's name collides with it.

After, `src/lib/holidays-core.ts` (plain; illustrative):

```ts
type HolidayDb = { from: (table: string) => any }; // minimal shape the Core uses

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

Behaviour note (needs a test; not yet verified): this function already filters `employees` by `user_id = context.userId` and `leave_requests` by `employee_id`, so the explicit filters are unchanged. The intended difference is which client runs them when the service key is missing: the new code throws instead of running on the RLS client. When the key is present, the client is the same service client as before. Whether the filters alone make the Core independent of RLS is not established. The test to add: with `SUPABASE_URL` or `SUPABASE_SERVICE_ROLE_KEY` unset, the wrapper rejects and does not return data from the caller's client; with env set, the Core returns the same result as before. Each later extraction must repeat this check: the caller's RLS client is never a valid substitute for the service client unless the Core is proven to depend only on rows the user may read.

### 2.3 Test recipe

1. Unit tests (`bun test tests/unit`). Use `InMemoryTestDatabase` and pass the client directly to the Core, as `tests/unit/f40-optional-holiday.test.ts:38-41` already does:
   ```ts
   const db = new InMemoryTestDatabase();
   await seedDatabase(db);
   const client = db.createClient();
   const out = await getMyOptionalHolidayClaimsCore(client, { year: 2026, userId: TEST_IDS.users.employee });
   ```
   No env is needed; `tests/fixtures/isolate-env.ts` keeps the live backend off.
2. `dbError` tests (plain unit tests): pass the literal `{ code: "23505", message: "duplicate key value violates unique constraint \"c_probe_unique\"" }`. Assert exact equality with `"This record already exists."` (section 2.1 map). Also assert the returned message contains none of `duplicate key`, `violates`, or `c_probe_unique`. Do not probe with single letters: the expected message contains `x` ("exists"), so a letter probe cannot distinguish a leak.
3. Real-SQLSTATE tests (`tests/integration`, `describe.skipIf(!testDbUrl)`): use `asRole` from `tests/fixtures/real-db.ts:43`. Inside the callback, insert a row, then insert a duplicate of its unique key on `tx`, and feed the caught error to `dbError`. A plain duplicate insert raises `23505`; `insert ... on conflict do nothing` never raises it, so it is not used. The target table and unique column are not chosen in this memo.
   ```ts
   await asRole("service_role", async (tx) => {
     await tx`insert into <table> (<unique_col>) values (<value>)`;          // first row, succeeds
     try {
       await tx`insert into <table> (<unique_col>) values (<value>)`;        // duplicate: raises 23505
       throw new Error("expected a unique violation");
     } catch (e) {
       expect(dbError(e as any, "fallback").message).toBe("This record already exists.");
     }
   });
   ```
   Note: `tx` is raw SQL, not supabase-js. If statements run after the caught error, wrap the duplicate in a savepoint, because the transaction is aborted after the error. Core functions that need a supabase-js-shaped `db` cannot be exercised against Postgres through these fixtures (see NEW-REM-007-1).

## 3. Acceptance check (against the spec)

- Pattern doc with before/after example using one existing small function: met, section 2.2. The after-example is illustrative; required changes are listed there.
- API of `src/lib/server-utils.server.ts` (`admin`, `fetchAll`, `dbError`) specified: met, section 2.1. `dbError` is defined in `src/lib/db-error.ts` and re-exported.
- Test recipe using `tests/fixtures/real-db.ts`: met, section 2.3, with the limitation noted.

## 4. Changes required in later tasks (not done here)

- Remove the `fallback` parameter and its callers (section 1.1 list), and update `holidays.functions.ts:12-15`, `tests/fixtures/isolate-env.ts:4-13` and the unit test that depends on the seam (`tests/unit/f40-optional-holiday.test.ts`). `tests/unit/work-sessions.test.ts` calls the Core with the in-memory client and has no fallback or `admin` reference, so removing the seam does not change it.
- Delete `balances-import.server.ts:52-68`; diff and replace `go-live.functions.ts:42`.
- Add lint rule: no bare `throw` of non-`Error` values in `src/lib/*.functions.ts` (REM-051/052).
- Migrate `*.functions.ts` to `doX(db, input)` in the order in D8.
- Decide the fate of `fnf.server.ts` Cores under D1 (move to plain modules, or exempt until REM-051 lands).

## 5. Risks

- Read literally, the 3.3 pattern collides with the 3.8 lint rule (section 1.7). The collision is avoided either by dynamic import, which REM-051 as written allows, or by D1 (plain Core modules). D1 is a choice, not a requirement. Dynamic import is a plan that holds only if the lint rule is static-only; whether the chosen ESLint rule also flags `import()` is not verified.
- Dynamic `import()` of `server-utils.server` from a `*.functions.ts` wrapper must be treated as allowed by REM-051; the rule should target static imports only. Otherwise every wrapper is blocked.
- Copy in the `dbError` map is user-facing and needs product review.
- Finding counts drifted (SRV-33 202 vs 201 and 16 vs 55; SRV-44 `fnf` about 300 vs 228). Use the counts in this memo.

## 6. New issues

- NEW-REM-007-1: No local-Postgres harness runs supabase-js-shaped clients. `tests/fixtures/real-db.ts:43` exposes only raw `postgres.js`. `tests/fixtures/auth-fixtures.ts:191-200` builds a real supabase-js client when `SUPABASE_URL` is set, but that targets a configured backend, not a local Postgres. Cores that take a supabase-js-shaped `db` therefore run in memory in unit tests, and against a live backend only when one is configured. Relates to SRV-36 and SRV-44.
- NEW-REM-007-2: 55 bare `throw <PostgREST error>` sites (e.g. `src/lib/approvals.functions.ts:397`, `:418`, `:1201`) throw non-`Error` objects. Relates to SRV-33.
- NEW-REM-007-3: `admin()` returns `Promise<any>` in three plain copies (`src/lib/audit-log.functions.ts:22`, `src/lib/go-live.functions.ts:36`, `src/lib/retention.functions.ts:14`), so the database client loses its type in those modules. Relates to SRV-44 and REM-082.
- NEW-REM-007-4: `client.server.ts:41-50` error text says "Connect Supabase in Lovable Cloud", which is a developer message surfaced through `admin()` once the fallback is removed. Its user-facing exposure should be checked. Relates to SRV-36.
