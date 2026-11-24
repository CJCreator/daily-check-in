# Ticket 29: Implement TanStack Router Parallel Loaders to Eliminate Waterfalls

**Phase:** Phase 4: Architectural Realignment & SSR Optimization  
**Priority:** High  
**Type:** architecture  
**Status:** ready-for-human  
**Estimated Effort:** L  
**Blocked by:** 20, 22  
**Audit Finding Reference:** ARCH-03  

---

## Target Files

- [src/routes/_authenticated/route.tsx](file:///C:/Users/HP/Projects/daily-check-in/src/routes/_authenticated/route.tsx)
- [src/routes/_authenticated/report.tsx](file:///C:/Users/HP/Projects/daily-check-in/src/routes/_authenticated/report.tsx)
- [src/routes/_authenticated/payroll-runs.tsx](file:///C:/Users/HP/Projects/daily-check-in/src/routes/_authenticated/payroll-runs.tsx)
- [src/features/reports/useReportData.ts](file:///C:/Users/HP/Projects/daily-check-in/src/features/reports/useReportData.ts)

---

## Problem Statement & Root Cause

Zero authenticated routes define TanStack Router `loader`s. Components fetch data via client hooks after mounting, creating 3-step sequential network waterfalls.

---

## Acceptance Criteria

- [ ] Define route `loader`s on core authenticated routes (`report.tsx`, `payroll-runs.tsx`, `approvals.tsx`) using `context.queryClient.ensureQueryData`.
- [ ] Execute independent prerequisite queries concurrently before component rendering starts.
- [ ] Navigation transition latency to initial paint drops below 500ms.

---

## Implementation Guidance

- Add `loader` functions to authenticated route declarations in `src/routes/_authenticated/`.
- Prefetch queries concurrently in loader promise array.
- Measure route transitions.

---

## Verification Command

```bash
bun run build && bun test tests/perf
```

---

## Resolution Notes (To be filled by completing agent)

- **Completed by (Agent / Session ID):** 
- **Date Completed:** 
- **Key Changes Made:** 
- **Verification Output:** 
