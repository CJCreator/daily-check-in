# Ticket 31: Reorganize src/lib God Directory into Vertical Domain Feature Slices

**Phase:** Phase 4: Architectural Realignment & SSR Optimization  
**Priority:** Medium  
**Type:** architecture  
**Status:** ready-for-human  
**Estimated Effort:** L  
**Blocked by:** 20, 22  
**Audit Finding Reference:** ARCH-05  

---

## Target Files

- [src/lib/](file:///C:/Users/HP/Projects/daily-check-in/src/lib/)
- [src/features/](file:///C:/Users/HP/Projects/daily-check-in/src/features/)

---

## Problem Statement & Root Cause

`src/lib/` contains 120+ files exceeding 1.2 MB of business logic (`payroll.server.ts`, `approvals.functions.ts`), while `src/features/` is treated purely as a UI dump.

---

## Acceptance Criteria

- [ ] Migrate domain server functions, queries, types, and hooks into vertical feature slices under `src/features/<domain>/{server,api,hooks,types}/`.
- [ ] Restrict `src/lib/` to shared platform utilities (`supabase`, `crypto`, `date`, `security`).
- [ ] All unit and integration tests continue to pass.

---

## Implementation Guidance

- Create vertical directories under `src/features/payroll`, `src/features/approvals`, etc.
- Move domain engines and update import paths across the codebase.
- Run full test suite.

---

## Verification Command

```bash
bun run typecheck && bun test tests/unit
```

---

## Resolution Notes (To be filled by completing agent)

- **Completed by (Agent / Session ID):** 
- **Date Completed:** 
- **Key Changes Made:** 
- **Verification Output:** 
