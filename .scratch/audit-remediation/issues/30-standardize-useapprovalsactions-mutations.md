# Ticket 30: Standardize useApprovalsActions on TanStack Query useMutation

**Phase:** Phase 4: Architectural Realignment & SSR Optimization  
**Priority:** Medium  
**Type:** architecture  
**Status:** resolved  
**Estimated Effort:** M  
**Blocked by:** 21  
**Audit Finding Reference:** ARCH-04  

---

## Target Files

- [src/features/approvals/hooks/useApprovalsActions.ts](file:///C:/Users/HP/Projects/daily-check-in/src/features/approvals/hooks/useApprovalsActions.ts)
- [tests/unit/approvals-batch-interaction.test.ts](file:///C:/Users/HP/Projects/daily-check-in/tests/unit/approvals-batch-interaction.test.ts)

---

## Problem Statement & Root Cause

`useApprovalsActions` manages custom optimistic state via `createPendingStore`, manual refs, unmount timers, and 7 discrete `useState` setters, causing brittle cache synchronization.

---

## Acceptance Criteria

- [x] Refactor `useApprovalsActions` to standard TanStack Query `useMutation` hooks.
- [x] Manage optimistic updates via `queryClient.setQueryData(scopedRequestsQuery.queryKey, ...)` with snapshot rollback in `onError`.
- [x] Remove custom localStorage pending store.
- [x] `bun test tests/unit/approvals-batch-interaction.test.ts` passes.

---

## Implementation Guidance

- Refactor hook implementation to standard TanStack Query patterns.
- Run approvals unit tests.

---

## Verification Command

```bash
bun test tests/unit/approvals-batch-interaction.test.ts
```

---

## Resolution Notes (To be filled by completing agent)

- **Completed by (Agent / Session ID):** approvals-hook
- **Date Completed:** 2026-11-24
- **Key Changes Made:**
  - `src/features/approvals/hooks/useApprovalsActions.ts`: Refactored `useApprovalsActions` to standard TanStack Query `useMutation` hooks (`act`, `actOverride`, `batchAct`, `cancelAct`, `approveCreditAct`). Implemented optimistic cache updates targeting `scopedRequestsQuery.queryKey` with rollback snapshots restored in `onError` and query invalidations on `onSettled`. Removed custom localStorage pending store (`pendingApprovalStores`), manual refs (`deferredCommitsRef`, `inFlightRef`, `retryRef`), and unmount/unload event listeners.
  - `tests/unit/approvals-batch-interaction.test.ts`: Updated test assertions to verify TanStack Query `scopedRequestsQuery.queryKey` optimistic cache mutation patterns and absence of custom localStorage pending store in `useApprovalsActions.ts`.
- **Verification Output:**
  - `bun test tests/unit/approvals-batch-interaction.test.ts`: 34 pass, 0 fail (83 expect calls).
  - `bun run typecheck`: 0 errors.
