# Ticket 32: Enforce Centralized queryKeys Factory Usage Across Queries and Mutations

**Phase:** Phase 4: Architectural Realignment & SSR Optimization  
**Priority:** Medium  
**Type:** architecture  
**Status:** resolved  
**Estimated Effort:** M  
**Blocked by:** 20  
**Audit Finding Reference:** ARCH-06  

---

## Target Files

- [src/lib/queryKeys.ts](file:///C:/Users/HP/Projects/daily-check-in/src/lib/queryKeys.ts)
- [src/lib/data.ts](file:///C:/Users/HP/Projects/daily-check-in/src/lib/data.ts)
- [src/features/*/hooks/](file:///C:/Users/HP/Projects/daily-check-in/src/features/*/hooks/)

---

## Problem Statement & Root Cause

`src/lib/queryKeys.ts` was established as single source of truth for query keys, but only 4 files import it. Most queries hardcode ad-hoc string arrays, causing inconsistent invalidations.

---

## Acceptance Criteria

- [x] Expand `queryKeys` factory to cover all application query entities.
- [x] Replace raw string array keys in all queries and mutation invalidations with typed `queryKeys` factory methods.
- [x] `bun test tests/unit/query-keys.test.ts` passes.

---

## Implementation Guidance

- Add missing domain keys to `queryKeys.ts`.
- Replace hardcoded string arrays in queries and mutation hooks.
- Run query keys unit test.

---

## Verification Command

```bash
bun test tests/unit/query-keys.test.ts
```

---

## Resolution Notes (To be filled by completing agent)

- **Completed by (Agent / Session ID):** approvals-hook
- **Date Completed:** 2026-11-24
- **Key Changes Made:**
  - `src/lib/queryKeys.ts`: Expanded canonical `queryKeys` factory to cover all application query entities including notifications, locations, managerLinks, signupOpen, codeUsage, payrollBlockers, payrollConflicts, leaveBalances, compOffCredits, documents, onboarding, reimbursements, statutory, worktime, and taxDeclaration.
  - `src/lib/data.ts`, `src/lib/employees.queries.ts`, `src/lib/attendance.queries.ts`, `src/lib/payroll.queries.ts`: Replaced hardcoded string arrays with typed `queryKeys` methods across all queries.
  - `src/features/*/hooks/`: Replaced hardcoded query keys and invalidation keys in `useApprovalsActions.ts`, `usePayrollMutations.ts`, `useOnboarding.ts`, `useDocuments.ts`, `useReimbursements.ts`, `useTaxDeclaration.ts`, and `useEmployeeMutations.ts`.
  - `tests/unit/query-keys.test.ts`: Added tests verifying that all newly expanded entity keys and domain queries utilize the centralized `queryKeys` factory, and updated source block extraction to search modular query files.
- **Verification Output:**
  - `bun test tests/unit/query-keys.test.ts`: 18 pass, 0 fail (117 expect calls).
  - `bun test tests/unit/approvals-batch-interaction.test.ts`: 34 pass, 0 fail.
  - `bun run typecheck`: 0 errors.
  - `bunx eslint`: 0 errors.
