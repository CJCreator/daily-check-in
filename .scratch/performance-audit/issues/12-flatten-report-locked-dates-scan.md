# Flatten the quadratic scan behind the report's locked-date set

Type: task
Status: closed
Blocked by: none
Severity: low

## Problem

`lockedDatesSet` in `src/routes/_authenticated/report.tsx` decides which attendance cells are frozen by a finalized/published payroll run. It walked the whole payslip-key set twice per day per run:

```ts
for (const d of days) {                    // ~31
  for (const r of locked) {                // N runs
    if (…) {
      for (const key of keys) {            // employees x runs
        if (key.startsWith(`${r.id}:`)) {  // string scan
```

That is `days x lockedRuns x allPayslipKeys` `startsWith` calls. With a few hundred employees and several finalized runs the key set runs to thousands of entries, so the `useMemo` recomputed millions of string comparisons whenever the month, payroll runs or payslip keys changed — a stall on the app's heaviest screen, which the map had already flagged as the desktop admin workhorse.

## Task

Parse each payslip key once into `(runId, employeeId)` and drive the day loop from that index, so the cost scales with the locked days it actually emits.

## Acceptance Criteria

- [x] The produced set is identical for the same inputs (same `employeeId|date` keys, same membership).
- [x] The active-run filtering (`finalized` / `published`, period overlapping the month) is unchanged.
- [x] Memo dependencies are unchanged, so the value still recomputes exactly when it should.
- [x] `bun run build` passes, tests stay green, no new TypeScript errors.

## Resolution

Rewrote the memo in `src/routes/_authenticated/report.tsx` to group `payslipKeys` once into `Map<runId, employeeId[]>` (splitting on the first `:`), then loop days x locked runs and emit from the map:

```ts
const employeeIds = employeesByRun.get(r.id);
if (!employeeIds) continue;
for (const employeeId of employeeIds) set.add(`${employeeId}|${dateStr}`);
```

The `startsWith` scan over the full key set is gone; work is now `O(payslipKeys)` to build the index plus one pass over the emitted `employeeId|date` pairs. Consumers (`lockedDatesSet.has(\`${employeeId}|${date}\`)` at the cell-rendering call sites) are untouched.

Verified: `bun run build` succeeds; `bun test tests/unit tests/integration tests/perf` → 91 pass / 0 fail; no new `tsc --noEmit` errors. No profiler measurement of the memo before/after was captured.
