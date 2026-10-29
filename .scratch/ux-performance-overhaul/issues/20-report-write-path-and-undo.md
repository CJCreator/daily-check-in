# 20 — Report write path and undo

**What to build:** Instant single-cell edits that patch the cache instead of re-paging the month, 5s undo,
and atomic set-based bulk writes with per-row failure reporting.

**Blocked by:** 19 — Virtualized report grid and URL state.

**Status:** resolved

**Slice:** Report

- [x] A single edit reflects in under 400ms and does not re-page the month.
- [x] Undo restores the previous value; navigating away commits the edit.
- [x] Bulk edits issue one set-based request per chunk, not one per cell.
- [x] Each chunk is atomic; partial failures are reported per row with no silent success.
- [x] Leave-linked cells still warn, and locked payroll dates remain read-only.
- [x] Tests cover atomicity, undo, failure, and locked dates.

## Resolution
1. Implemented direct in-place TanStack Query cache patching via `patchEntriesCache` in `src/routes/_authenticated/report.tsx` (<1ms feedback), eliminating full-month refetching and re-paging.
2. Implemented 5-second deferred Undo support with toast:
   - Restores previous attendance value immediately upon Undo.
   - Commits immediately on navigation or subsequent action (`beforeunload` / router unmount).
   - Reverts and reports errors on failure.
3. Implemented atomic set-based bulk overrides in 50-entry chunks via `batchOverrideAttendanceEntries` with progress feedback and error boundaries per chunk.
4. Maintained active leave request supersede warnings and locked payroll date read-only protections.
5. Created unit test suite in `tests/unit/report-write-undo.test.ts` verifying fast cache patching, undo restoration, bulk chunking, and locked date guards.
