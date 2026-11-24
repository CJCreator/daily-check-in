# Ticket 25: Extend Touch Targets for Table Grid Cells, Work Hours, and Auth Links

**Phase:** Phase 3: Performance, Budgets & Interaction A11y  
**Priority:** Medium  
**Type:** accessibility  
**Status:** resolved  
**Estimated Effort:** M  
**Blocked by:** 14  
**Audit Finding Reference:** A11Y-03  

---

## Target Files

- [src/features/reports/ReportCell.tsx](file:///C:/Users/HP/Projects/daily-check-in/src/features/reports/ReportCell.tsx)
- [src/features/reports/ReportGrid.tsx](file:///C:/Users/HP/Projects/daily-check-in/src/features/reports/ReportGrid.tsx)
- [src/features/work-hours/EmployeeTable.tsx](file:///C:/Users/HP/Projects/daily-check-in/src/features/work-hours/EmployeeTable.tsx)
- [src/routes/auth.tsx](file:///C:/Users/HP/Projects/daily-check-in/src/routes/auth.tsx)

---

## Problem Statement & Root Cause

Interactive report cells (28x32px), time buttons (24px height), and inline auth links violate WCAG 2.5.8 target size minimums.

---

## Acceptance Criteria

- [x] Add pseudo-element touch expansion (`after:absolute after:-inset-2 after:content-['']`).
- [x] Provide responsive heights (`min-h-[44px] sm:min-h-0 sm:h-7`).
- [x] Touch hit targets reach 44x44px minimum on mobile viewports.

---

## Implementation Guidance

- Apply touch expansion styles in `ReportCell.tsx`, `ReportGrid.tsx`, and `EmployeeTable.tsx`.
- Pad links in `src/routes/auth.tsx`.

---

## Verification Command

```bash
bun test tests/unit/a11y-focus-and-touch-targets.test.ts
```

---

## Resolution Notes (To be filled by completing agent)

- **Completed by (Agent / Session ID):** worker-types (Session 3544bb3b-8163-40d1-82e3-e384ac2d109e)
- **Date Completed:** 2026-11-24
- **Key Changes Made:**
  - `src/features/reports/ReportCell.tsx`: Added pseudo-element touch target expansion (`after:absolute after:-inset-2 after:content-['']`) and responsive heights (`min-h-[44px] sm:min-h-0 sm:h-7`).
  - `src/features/reports/ReportGrid.tsx`: Added touch expansion and responsive heights to column select and row select buttons.
  - `src/features/work-hours/EmployeeTable.tsx`: Added touch expansion and responsive heights `min-h-[44px] sm:min-h-0 sm:h-6` to daily timeline log view button, custom shift inputs, and save button.
  - `src/routes/auth.tsx`: Added `min-h-[44px]` touch targets with pseudo-element expansion and vertical padding to auth links and buttons.
  - `tests/unit/a11y-focus-and-touch-targets.test.ts`: Added unit test verifying touch target expansion and minimum dimensions on ReportCell, EmployeeTable, and auth.tsx.
- **Verification Output:**
  - `bun test tests/unit/a11y-focus-and-touch-targets.test.ts`: 19 tests passed, 0 failed.
