# Ticket 35: Archive Historical SQL Cutover Scripts to scripts/archive/

**Phase:** Phase 4: Architectural Realignment & SSR Optimization  
**Priority:** Low  
**Type:** task  
**Status:** resolved  
**Estimated Effort:** S  
**Blocked by:** None  
**Audit Finding Reference:** DEAD-03  

---

## Target Files

- [scripts/prod-catch-up-0060-0098.sql](file:///C:/Users/HP/Projects/daily-check-in/scripts/prod-catch-up-0060-0098.sql)
- [scripts/prod-catch-up-0039-0059.sql](file:///C:/Users/HP/Projects/daily-check-in/scripts/prod-catch-up-0039-0059.sql)
- [scripts/prod-preflight.sql](file:///C:/Users/HP/Projects/daily-check-in/scripts/prod-preflight.sql)
- [scripts/verify-production.sql](file:///C:/Users/HP/Projects/daily-check-in/scripts/verify-production.sql)

---

## Problem Statement & Root Cause

Large historical database cutover scripts (>400 KB) remain in top-level `scripts/` without clear documentation, creating ambiguity regarding active migration workflows.

---

## Acceptance Criteria

- [x] Move one-off historical scripts into `scripts/archive/`.
- [x] Add a brief `scripts/archive/README.md` explaining their historical role.

---

## Implementation Guidance

- Create `scripts/archive/` directory.
- Move the 4 historical SQL scripts.
- Write a short markdown readme.

---

## Verification Command

```bash
Get-ChildItem scripts/archive
```

---

## Resolution Notes (To be filled by completing agent)

- **Completed by (Agent / Session ID):** worker-migrations / f3db0d36-2e74-409c-b72d-58143d67f80d
- **Date Completed:** 2026-11-24
- **Key Changes Made:**
  - Created directory `scripts/archive/` and moved `prod-catch-up-0039-0059.sql`, `prod-catch-up-0060-0098.sql`, `prod-preflight.sql`, and `verify-production.sql` using `git mv`.
  - Authored `scripts/archive/README.md` outlining the context, purpose, and historical usage for each script.
  - Updated path constants in `scripts/build-prod-catch-up.ts` (`CATCH_UP_FILE` and `PREFLIGHT_FILE`) to target `scripts/archive/`, and updated test assertions in `tests/integration/real-db-policies.test.ts`.
- **Verification Output:**
  - `Get-ChildItem scripts/archive` confirms all 4 SQL files + README.md present.
  - `bun test tests/unit/prod-catch-up-script.test.ts` (12 pass, 0 fail).
  - `tests/integration/real-db-policies.test.ts` (13 pass, 14 skip, 0 fail). 
