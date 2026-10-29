# 24 — Directory search and offboarding picker

**What to build:** A searchable, sortable people directory with scoped inline edits, and a searchable employee
picker for offboarding instead of raw identifiers.

**Blocked by:** 05 — Navigation shell and hubs.

**Status:** resolved

**Slice:** Payroll + HR

- [x] Directory search matches name, email, and employee code; sort covers name, team, and role.
- [x] Filters and search persist in the URL and have clear empty and no-result states.
- [x] HR can edit role and team inline; manager scope is enforced.
- [x] Offboarding opens a searchable picker showing name, code, and team.
- [x] No screen requires a raw UUID or employee identifier from memory.
- [x] Tests cover scope, search, inline edit, and picker selection.

## Resolution
- Added `validateSearch` (`search`, `teamId`, `sort`, `order`) to `/_authenticated/employees` route with URL query persistence.
- Implemented `filterAndSortEmployees` matching name, email, and employee code (case-insensitive substring) and sorting across name, team, and primary role.
- Added search & filter toolbar in `employees.tsx` with clear/reset actions and dedicated empty/no-result states with "Clear filters" button.
- Retained manager scope enforcement for team management and guarded inline role edits (zero-admin and last-role guardrails).
- Replaced raw UUID/code text input in `employees_.offboarding.tsx` Initiate Offboarding modal with a searchable candidate picker displaying employee name, employee code, and team name.
- Created `tests/unit/directory-search-picker.test.ts` (15 passing tests).
