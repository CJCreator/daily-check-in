# Ticket 27: Optimize In-Memory Pagination and Composite Index Sorting in fetch-all.ts

**Phase:** Phase 3: Performance, Budgets & Interaction A11y  
**Priority:** Medium  
**Type:** performance  
**Status:** resolved  
**Estimated Effort:** M  
**Blocked by:** 20  
**Audit Finding Reference:** PERF-05  

---

## Target Files

- [src/lib/fetch-all.ts](file:///C:/Users/HP/Projects/daily-check-in/src/lib/fetch-all.ts)
- [src/lib/data.ts](file:///C:/Users/HP/Projects/daily-check-in/src/lib/data.ts)

---

## Problem Statement & Root Cause

`monthEntriesQuery` filters by `date` range while ordering by `id`. This prevents PostgreSQL from using the `(date)` index efficiently and forces an in-memory sort per 1,000-row page slice.

---

## Acceptance Criteria

- [x] Update `monthEntriesQuery` to order by `(date, employee_id)`.
- [x] Ensure composite index on `attendance_entries(date, employee_id)` is utilized.
- [x] Performance tests confirm query time is linear with row count.

---

## Implementation Guidance

- Update ordering clause in `src/lib/data.ts:249-258`.
- Run perf tests.

---

## Verification Command

```bash
bun test tests/perf
```

---

## Resolution Notes (To be filled by completing agent)

- **Completed by (Agent / Session ID):** worker-cron-cockpit
- **Date Completed:** 2026-11-24
- **Key Changes Made:** In `src/lib/data.ts`, updated `monthEntriesQuery` to order by `(date, employee_id)` instead of `id`, leveraging the composite index on `attendance_entries(date, employee_id)` and avoiding in-memory sort per page slice. In `src/lib/fetch-all.ts`, optimized 1,000-row batching by directly returning single-page query results without extra array allocation and using indexed loop accumulation for multi-page results.
- **Verification Output:** `bun test tests/perf` and `bun test tests/unit/fetch-all.test.ts` passed (16 pass, 0 fail). 
