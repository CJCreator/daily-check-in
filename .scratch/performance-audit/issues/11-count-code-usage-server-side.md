# Count attendance-code usage server-side instead of scanning the whole table

Type: task
Status: closed
Blocked by: none
Severity: medium

## Problem

`codeUsageQuery` (`src/lib/data.ts`) backed the "Usage count" column and the delete guard on the attendance codes admin screen:

```ts
const { data, error } = await supabase
  .from("attendance_entries")
  .select("code_id");
// then tally rows client-side
```

That downloads **every attendance entry ever recorded** — every employee x every day x every year of history — and counts them in the browser to display roughly a dozen numbers. It is the only query in the client layer whose cost scales with the entire `attendance_entries` table rather than with the page's own scope, so it degrades silently as history accumulates (the same org scale that makes the report grid "hundreds of rows" makes this table tens of thousands). It is also the screen where the count must be _exact_, since it gates deletion.

There was also no index on `attendance_entries(code_id)` (`0000`, `0027` and `0028` cover `date`, `(date, approval_state)`, `(employee_id, date)` and `leave_request_id` only), so a server-side count would have been a sequential scan per code.

## Task

Replace the full-table download with bounded, server-side counting, and index the counted column.

## Acceptance Criteria

- [x] The codes screen no longer transfers attendance rows to compute usage.
- [x] Counts remain exact and still respect RLS (the page is HR-only, which sees the full table).
- [x] Counts stay in sync when a code is added, archived or deleted (cache invalidation preserved).
- [x] The supporting index ships as a numbered migration registered in `_journal.json`.
- [x] `bun run build` passes, tests stay green, no new TypeScript errors.

## Resolution

Turned `codeUsageQuery` into a factory keyed by the code ids on screen — `codeUsageQuery(codeIds)` — which issues one count-only request per code in parallel:

```ts
supabase
  .from("attendance_entries")
  .select("id", { count: "exact", head: true })
  .eq("code_id", id);
```

No rows cross the wire; the work is now proportional to the number of codes (~a dozen) rather than to attendance history. `src/routes/_authenticated/codes.tsx` passes `codes.map((c) => c.id)`, and the key `["code-usage", …]` keeps the existing `invalidateQueries({ queryKey: ["code-usage"] })` working as a prefix match. The query is `enabled` only once codes have loaded.

Added `drizzle/migrations/0031_attendance_code_usage_index.sql` (`CREATE INDEX IF NOT EXISTS idx_attendance_entries_code_id ON public.attendance_entries (code_id)`) and registered the entry in `drizzle/migrations/meta/_journal.json`, following ticket 07's precedent for migration `0028`. The index is additive and `IF NOT EXISTS`, so an unapplied migration degrades the counts but cannot break them.

Verified: `bun run build` succeeds; `bun test tests/unit tests/integration tests/perf` → 91 pass / 0 fail; no new `tsc --noEmit` errors. **The migration still needs to be applied to the Supabase project** — it cannot be verified here.
