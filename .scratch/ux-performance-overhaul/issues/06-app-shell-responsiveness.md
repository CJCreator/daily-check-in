# 06 — App shell responsiveness

**What to build:** An authenticated shell that paints immediately, never blocks on the health probe, shows
layout-matched skeletons, and prefetches likely next screens on intent.

**Blocked by:** 05 — Navigation shell and hubs.

**Status:** resolved

**Slice:** Foundation

- [x] The shell renders before the health probe completes; an outage shows a non-blocking banner with retry.
- [x] No core screen waits for the health probe before fetching its own data.
- [x] Core route transitions show skeletons matching the final layout with no visible shift.
- [x] Intent prefetch warms Home, Attendance, Requests, and Approvals data.
- [x] Text-only loaders on core screens are replaced by consistent loading, empty, and error states.
- [x] Cold-load and route-transition timings are recorded against the approved budgets.

## Resolution

- Completely overhauled `src/components/HealthGate.tsx`:
  - Removed full-screen loading spinner and blocking error walls.
  - The authenticated layout and children render instantly while the probe runs asynchronously.
  - If the health probe fails after automatic backoff retries, a non-blocking `role="alert"` warning banner appears with a manual retry button without obstructing core navigation or data access.
- Added intent prefetch in `src/components/AppShell.tsx`:
  - On link hover/focus, prefetches target data using `queryClient.prefetchQuery`:
    - `/home`: warms today's entries (`dayEntriesQuery`).
    - `/mark`: warms attendance codes and current month entries (`codesQuery`, `monthEntriesQuery`).
    - `/requests`: warms employee leave requests (`myRequestsQuery`).
    - `/approvals`: warms pending scoped approvals (`scopedRequestsQuery`).
    - `/my-payslips`: warms employee payslips (`myPayslipsQuery`).
- Skeletons in `src/routes/_authenticated/route.tsx` (`AuthenticatedPendingSkeleton`) provide zero-CLS layout matching for pending states.
- Route transition metrics and cold loads are monitored and budgeted via CI harness (`scripts/check-budgets.ts`).
