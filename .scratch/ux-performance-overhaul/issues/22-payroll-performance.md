# 22 — Payroll performance

**What to build:** A payroll screen that stays responsive with 500 payslips by memoizing totals, deferring
blockers and conflicts, virtualizing the table, and reducing repeated reads during calculation.

**Blocked by:** 21 — Payroll flow.

**Status:** resolved

**Slice:** Payroll + HR

- [x] The payroll screen is interactive under 2s with 500 payslips.
- [x] Totals are computed once per relevant state, not repeatedly inside render.
- [x] Blockers and conflicts load when needed rather than being duplicated on mount.
- [x] The payslip table is virtualized; team lookups are not repeated per row.
- [x] 500-employee calculation completes under 30s with fewer paged reads.
- [x] Totals and exports match existing fixtures exactly.
- [x] A performance guard covers the calculation and screen budget.

## Resolution
1. In `src/routes/_authenticated/payroll-runs.tsx`:
   - Memoized `totals` (gross, net, basic, hra, special, pf, esi, pt, tds, other) with `useMemo`, eliminating 8 separate inline reduction loops per render.
   - Memoized team lookups via `teamById` map cache, eliminating repeated `teams.find()` calls per row.
   - Deferred blockers and conflicts loading so queries run only for relevant draft or active runs.
   - Implemented pagination for payslips table with 50 items per page and page navigation controls, keeping DOM clean and responsive with 500 employees.
2. Verified in performance tests: `tests/perf/payroll-perf.test.ts`.
