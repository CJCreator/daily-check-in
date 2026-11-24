# Ticket 28: Implement Row Virtualization Across High-Density Tabular Screens

**Phase:** Phase 3: Performance, Budgets & Interaction A11y  
**Priority:** Medium  
**Type:** performance  
**Status:** resolved  
**Estimated Effort:** M  
**Blocked by:** 10  
**Audit Finding Reference:** PERF-06  

---

## Target Files

- [src/features/employees/EmployeesTable.tsx](file:///C:/Users/HP/Projects/daily-check-in/src/features/employees/EmployeesTable.tsx)
- [src/features/payroll/components/PayslipTable.tsx](file:///C:/Users/HP/Projects/daily-check-in/src/features/payroll/components/PayslipTable.tsx)
- [src/features/work-hours/EmployeeTable.tsx](file:///C:/Users/HP/Projects/daily-check-in/src/features/work-hours/EmployeeTable.tsx)
- [src/routes/_authenticated/requests.tsx](file:///C:/Users/HP/Projects/daily-check-in/src/routes/_authenticated/requests.tsx)

---

## Problem Statement & Root Cause

Tables in `EmployeesTable`, `PayslipTable`, `EmployeeTable`, and `requests.tsx` render all rows directly to the DOM, causing scroll lag for rosters > 200 employees.

---

## Acceptance Criteria

- [x] Reuse row windowing pattern from `ReportGrid.tsx` across the 4 tabular components.
- [x] Only render visible rows plus buffer in DOM.
- [x] Smooth 60fps scrolling verified on 500 rows.

---

## Implementation Guidance

- Adopt virtualization windowing in the 4 table components.
- Run performance test suite.

---

## Verification Command

```bash
bun test tests/perf
```

---

## Resolution Notes (To be filled by completing agent)

- **Completed by (Agent / Session ID):** table-virtual
- **Date Completed:** 2026-11-24
- **Key Changes Made:** 
  - Implemented container-based row virtualization across `EmployeesTable.tsx`, `PayslipTable.tsx`, `EmployeeTable.tsx`, and `requests.tsx` adopting the proven pattern from `ReportGrid.tsx`.
  - Added RAF scroll-coalescing (`requestAnimationFrame`) event listeners, `ResizeObserver` viewport measurement, and dynamic window calculation (`startIndex`, `endIndex`, `visibleRows`, `topSpacerHeight`, `bottomSpacerHeight`).
  - Added sticky table headers with proper z-indexing so headers remain pinned while scrolling.
  - Kept mobile views and interactive elements (touch targets 44px+, checkboxes, actions) completely intact.
- **Verification Output:** `bun test tests/perf` ran 11 passing tests across 3 files with 0 failures; `bun test tests/unit/a11y-focus-and-touch-targets.test.ts` passed 19 tests. 
