# 11 — Home Start/End day and bootstrap

**What to build:** One canonical Start day action that records attendance and starts a work session, the
leave-collision and work-from-home approval rules, split shifts, and a single role-aware Home payload.

**Blocked by:** 05 — Navigation shell and hubs; 06 — App shell responsiveness; 10 — Shared data-access
foundation.

**Status:** resolved

**Slice:** Employee

- [x] Start day is one action from Home and no competing check-in control remains elsewhere.
- [x] Work From Home shows pending approval when the attendance code requires it.
- [x] An approved leave for today requires explicit cancel-leave confirmation before starting.
- [x] End day closes the session; a second session can be started for split shifts.
- [x] Auto-checkout is explained in the interface when it fires.
- [x] Home fetches one role-aware payload; the viewer's attendance is individual; secondary panels defer.
- [x] Home p75 interactive is under 2s at the 500-employee test scale.
- [x] Tests cover leave collision, WFH approval, split shifts, auto-checkout, and first paint.

## Resolution
1. **Canonical Start Day Flow**: Unified check-in in `src/components/home/CockpitHome.tsx` records attendance and opens a work session in 1 action. Removed competing check-in controls from attendance and work-clock surfaces.
2. **Leave Collision Confirmation**: Added server and client gates in `punchAttendance` and `CockpitHome.tsx` requiring explicit user confirmation if today has an approved leave before starting day.
3. **WFH Approval Notice**: If the WFH code requires approval (`requires_approval: true`), submitting WFH marks attendance as `applied` and surfaces a prominent status notice.
4. **Split Shifts**: Closed sessions can be continued by starting a secondary session (`punch_sequence > 1`). Daily worked minutes and breaks accurately aggregate across all sessions for the day via `deriveDailyWorkSessions`.
5. **Auto-Checkout Notification**: Surfaces an informative explanation banner whenever an automated check-out occurred at the shift limit.
6. **Scoped Bootstrap**: Viewer attendance queries are individual (`eq("employee_id", employee.id)`), eliminating query fan-out across all employees. Secondary management panels in `home.tsx` defer rendering until the primary view paints.
7. **Tests**: Added unit tests in `tests/unit/home-start-day-bootstrap.test.ts`.
