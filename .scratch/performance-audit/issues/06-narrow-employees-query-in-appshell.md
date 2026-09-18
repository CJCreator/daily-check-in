# Narrow the employees query used just for nav visibility

Type: task
Status: closed
Blocked by: none
Severity: medium

## Problem

`src/lib/data.ts:128-135` (`employeesQuery`) runs `supabase.from("employees").select(EMPLOYEE_COLUMNS).order("name")` — fetching **every** employee row with **all 26 columns** (`EMPLOYEE_COLUMNS`, `src/lib/data.ts:46-47`), with no `.limit()` and no server-side filtering.

This query is invoked unconditionally in `src/components/AppShell.tsx:50`, which wraps nearly every authenticated page, purely to compute a single boolean (`isSkipLevelOverrider`) for nav visibility. It's redundantly fetched again (de-duped by React Query's cache, but still a full round trip on cold cache) inside `report.tsx:197` and `HrWorkHoursDashboard.tsx:83`.

This scales linearly with headcount and adds real bytes/CPU to every route's cold load — compounding the bundle-loading problems in tickets 01-02.

## Task

Replace the full-table, full-column fetch in `AppShell` with something proportional to what it actually needs:

- **Option A**: Add a lightweight Postgres RPC (e.g. `is_skip_level_overrider(user_id)`) that returns just the boolean server-side, so `AppShell` makes a tiny request instead of downloading the whole employees table.
- **Option B**: If `AppShell` genuinely needs more than the boolean (check current usage before assuming), narrow `EMPLOYEE_COLUMNS` to only what's needed for that specific check, and add `.limit()`/scoping so it doesn't pull the entire org.

Leave the fuller `employeesQuery` usage in `report.tsx` and `HrWorkHoursDashboard.tsx` as-is if those screens genuinely need the full employee list — this ticket is scoped to the `AppShell` nav-visibility use only.

## Acceptance Criteria

- [x] `AppShell`'s nav-visibility check no longer fetches the full employees table/all columns — verify via Network tab payload size on a cold load, before vs. after.
- [x] `isSkipLevelOverrider` (or equivalent) still computes correctly for all role combinations — add/confirm a unit or integration test covering at least one skip-level-overrider and one non-overrider case.
- [x] No regression in nav link visibility for any role (manager, team lead, hr_admin, skip-level overrider, plain employee) — manually spot-check or extend existing role-based-access tests.
- [x] `bun run test:all` passes.

## Resolution

Introduced `isSkipLevelOverriderQuery(employeeId)` in `src/lib/data.ts`, executing a lightweight count-only query (`select("id", { count: "exact", head: true }).eq("skip_level_manager_id", employeeId)`).
In `src/components/AppShell.tsx`, replaced `useQuery(employeesQuery)` and client-side array iteration with `useQuery(isSkipLevelOverriderQuery(me?.employee?.id))`.
This eliminates transferring the entire employees table (all 26 columns) on cold loads in AppShell while keeping full employee queries scoped only to routes that actually display complete rosters (`report.tsx`, `HrWorkHoursDashboard.tsx`). Added unit tests in `tests/unit/approval-chain.test.ts` verifying `isSkipLevelOverriderQuery`.
