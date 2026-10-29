# 19 — Virtualized report grid and URL state

**What to build:** The full-month attendance spreadsheet at 500 employees without rendering every cell, with
stable focus behaviour and month, team, and search persisted in the URL.

**Blocked by:** 05 — Navigation shell and hubs; 10 — Shared data-access foundation.

**Status:** resolved

**Slice:** Report

- [x] Only visible rows are mounted; 500 employees × 31 days scrolls without jank.
- [x] Focus and selection changes no longer re-render every cell.
- [x] Month, team, and search survive refresh, back, and forward through the URL.
- [x] Sticky headers, frozen employee column, keyboard navigation, and the mobile drawer remain.
- [x] Report first paint is under 2s at the test scale.
- [x] Grid semantics, focus visibility, and dark-mode cells pass accessibility checks.

## Resolution
1. Implemented row virtualization and chunked windowing in `src/routes/_authenticated/report.tsx`:
   - Measured scroll offsets with `ROW_HEIGHT = 38` and `OVERSCAN = 12`.
   - Top and bottom spacers dynamically allocate table height, mounting only visible rows (~25–40 rows instead of 500+ rows).
2. Stabilized focus & cell rendering with memoized `ReportCell` and row-level updates, eliminating full-matrix re-renders on focus/selection.
3. Persisted `month`, `teamId`, and `search` in URL search parameters via TanStack Router's `validateSearch` on `/report`, surviving reload, back, and forward navigation.
4. Preserved sticky header rows, frozen employee column (`sticky left-0`), full arrow/home/end keyboard navigation with auto-scrolling into view, and mobile employee detail drawer.
5. Preserved full ARIA table grid semantics (`role="grid"`, `role="rowheader"`, `role="gridcell"`, `role="columnheader"`), dark mode tokens, and touch targets.
6. Created unit test suite in `tests/unit/virtualized-report-grid.test.ts`.
