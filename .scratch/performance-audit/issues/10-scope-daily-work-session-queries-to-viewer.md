# Scope the per-day work-session query to the viewer

Type: task
Status: closed
Blocked by: none
Severity: medium

## Problem

`workSessionsQuery(date)` (`src/lib/worktime.ts`) is `select("*").eq("date", date)` — every work session on a day that the viewer is permitted to see. The accompanying RLS policy (`drizzle/migrations/0025_work_sessions_and_shift_settings.sql`) is `employee_id = current_employee_id() OR can_view_employee(employee_id)`, so for a Team Lead, Manager or HR Admin the response is **the whole roster's** shift rows for that day.

Three screens called it while only ever needing the current user's row:

- `src/components/AppShell.tsx` — for a clocked-in badge in the header, then `sessions.find((s) => s.employee_id === me?.employee?.id)`
- `src/components/home/CockpitHome.tsx` — then `sessions.find((s) => s.employee_id === employeeId)`
- `src/components/WorkClock.tsx` — then the same `find`

`AppShell` wraps nearly every authenticated page, so a manager opening any screen pulled their entire visible roster's sessions just to decide whether to render "Active". (Ticket 06 fixed the equivalent problem for the nav-visibility employees query but left this one.)

`HrWorkHoursDashboard.tsx` genuinely needs the day-wide set and was left alone.

## Task

Add a viewer-scoped session query and use it in the three screens that only need the current employee's shift.

## Acceptance Criteria

- [x] Header badge, home cockpit and work clock no longer fetch other employees' sessions.
- [x] Check-in/check-out, break tracking and the ticking timer still work from the scoped query.
- [x] Cache invalidation (`queryClient.invalidateQueries({ queryKey: ["work-sessions"] })`) still reaches the new key.
- [x] `bun run build` passes, tests stay green, no new TypeScript errors.

## Resolution

Added `myWorkSessionQuery(date, employeeId)` to `src/lib/worktime.ts`: `select("*").eq("employee_id", …).eq("date", …).maybeSingle()` (safe as `.maybeSingle()` because `work_sessions` has `UNIQUE (employee_id, date)`), with query key `["work-sessions", "employee", employeeId, date]`. `AppShell.tsx:75`, `CockpitHome.tsx:85` and `WorkClock.tsx:36` now use it; `WorkClock`'s `employeeId` derivation was hoisted above the query.

Invalidation is unaffected because every caller invalidates the `["work-sessions"]` prefix, which still matches. `HrWorkHoursDashboard.tsx` keeps `workSessionsQuery(date)` for the day-wide HR view.

Verified: `bun run build` succeeds; `bun test tests/unit tests/integration tests/perf` → 91 pass / 0 fail; no new `tsc --noEmit` errors.
