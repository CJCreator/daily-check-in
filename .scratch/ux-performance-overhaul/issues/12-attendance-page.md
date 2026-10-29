# 12 — Attendance page

**What to build:** Attendance as a dedicated calendar and history surface with brushes, split-session
timeline, month summary, and holiday access — with no check-in controls.

**Blocked by:** 11 — Home Start/End day and bootstrap.

**Status:** resolved

**Slice:** Employee

- [x] The month calendar, brushes, session timeline, and month summary are available in one screen.
- [x] No Start, Break, or End controls appear on Attendance.
- [x] Past dates remain locked for employees; manager override behaviour is unchanged.
- [x] Missing past working dates show the explicit neutral glyph; dark-mode cells follow the design system.
- [x] Month and employee context are retained in the URL where applicable.
- [x] Touch targets, grid keyboard navigation, and focus visibility pass accessibility checks.

## Resolution
1. **Dedicated History & Calendar Surface**: Attendance page in `src/routes/_authenticated/mark.tsx` strictly focuses on monthly attendance calendar, fast-mark brushes, day details, and month totals.
2. **Removed Check-in Controls**: Stripped `<WorkClock />` and the Today's Quick-Punch box (which competed with Home).
3. **Daily Session Timeline**: Added inline session timeline section displaying all check-in/out and break intervals for selected or current dates, with support for split shifts.
4. **URL Persistence**: Retained `month` and `employeeId` in URL search parameters (`?month=YYYY-MM&employeeId=...`) with TanStack Router search validation and navigation sync.
5. **Locked Past Dates & Missing Glyph**: Maintained locked past dates for employees directing them to team leads for corrections. Cleanly renders the neutral `·` glyph for past missing working dates with 44px+ touch targets and full keyboard navigation.
