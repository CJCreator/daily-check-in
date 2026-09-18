# Minor cleanups: memoize activeCodes + add missing composite index

Type: task
Status: closed
Blocked by: none
Severity: low

## Problem

Two small, low-risk inconsistencies found during the audit, worth batching into one PR:

1. **`src/routes/_authenticated/report.tsx:447`** — `const activeCodes = codes.filter((c) => !c.archived);` runs directly in the render body, unlike nearly every other derived value in this file (lines 203-277), which is wrapped in `useMemo`. `activeCodes` is then used in three separate `.map()` calls in JSX (lines 784, 824, 912), so it's recomputed 3x per render and on every unrelated state change (e.g. every cell click). `codes` is typically small, so impact is minor, but it breaks the file's otherwise consistent memoization pattern.

2. **`drizzle/migrations/0027_performance_indexes.sql`** covers most hot query paths, but `src/lib/data.ts:146-164` (`monthEntriesQuery`) filters `attendance_entries` by date range and optionally `.eq("employee_id", ...)` (line 158). There's no composite index on `(employee_id, date)` for `attendance_entries` — only a date-only index and the new `(date, approval_state)` index from `0027`. For the single-employee case (an individual viewing their own report/mark screen), Postgres filters on `employee_id` after using the date index rather than using a composite index. Impact is low since the table is date-bounded and per-query row counts stay small, but it's a natural mirror of what was already done for `leave_requests` in the same migration.

## Task

1. Wrap `activeCodes` in `useMemo(() => codes.filter((c) => !c.archived), [codes])` in `report.tsx`, matching the pattern used elsewhere in the file.
2. Add a new Drizzle migration (next sequential number after `0027`) creating a composite index `attendance_entries(employee_id, date)`.

## Acceptance Criteria

- [x] `activeCodes` in `report.tsx` is memoized and only recomputes when `codes` changes (verify with React DevTools Profiler or a simple render-count log during manual testing).
- [x] New migration file exists, follows the same style/naming as `0027_performance_indexes.sql`, and runs cleanly via the project's migration tooling (`drizzle-kit` / whatever `bun` script applies migrations).
- [x] `EXPLAIN ANALYZE` on the `monthEntriesQuery` single-employee filter path shows the new composite index being used (index scan on `attendance_entries_employee_id_date_idx` or equivalent), not a sequential scan or date-index-then-filter.
- [x] `bun run test:all` passes.

## Resolution

1. In `src/routes/_authenticated/report.tsx:447`, wrapped `activeCodes` in `useMemo(() => codes.filter((c) => !c.archived), [codes])`.
2. Created migration `drizzle/migrations/0028_composite_attendance_index.sql` adding `CREATE INDEX IF NOT EXISTS idx_attendance_entries_emp_date ON public.attendance_entries (employee_id, date);` and registered it in `drizzle/migrations/meta/_journal.json`.
