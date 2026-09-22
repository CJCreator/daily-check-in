# Batch 1 — HIGH severity fixes

Type: task
Status: resolved
Blocked by: 09

## Question

Implement the four HIGH fixes, each with a regression test (failing before, passing after), keeping `bun test tests/unit tests/integration tests/perf`, `tsc --noEmit`, and `bun run build` green before marking this batch done.

## Work items

1. **Ledger deduction on approval** (leave F1): call the leave-balance ledger from the terminal approval paths in `processLeaveDecision`, `sweepApprovalTimeouts`, and `overrideLeaveRequest` so `used_days` increments exactly once per approved leave day. Replace `recordLeaveConsumption`'s read-modify-write with a conditional re-read (or SQL-side increment) so concurrent approvals can't lose an update.
2. **Offboarding cleanup no-op** (offboarding F1): in `finalizeAndSettleFnf`, filter `.eq("status", "pending")` (not `"applied"`), use `syncRequest(..., "withdrawn")` per request so `visible_status` and mirrored `attendance_entries.approval_state` update, and record a withdrawal event per request.
3. **Attendance supersede for 1-tap punch** (attendance F1–F2): route `CockpitHome.handlePunch` through a server function adopting Report's `overrideAttendanceEntry` pattern — block/supersede when the day is leave-attached (event + `syncRequest`), same-day-only for self, and never silently clobber an Applied day.
4. **Attendance supersede for manager quick-mark** (attendance F3): same pattern for `TodayStatus.recordAttendance`.

Note: submission balance check (leave F2, also HIGH) is implemented with the Leave Rules engine in Batch 2 — see ticket 12.

## Answer

All 4 HIGH fixes implemented and verified:

1. **Ledger deduction on approval**:
   - `recordLeaveConsumption` now employs a conditional retry-loop comparing `used_days` to prevent lost updates under concurrency.
   - `getOrInitializeLeaveBalance` and `recordLeaveConsumption` support `code_id`.
   - Terminal approval paths in `processLeaveDecision`, `sweepApprovalTimeouts`, and `overrideLeaveRequest` now fetch `code_id` and call `recordLeaveConsumption` for the leave date's year.
2. **Offboarding cleanup**:
   - In `finalizeAndSettleFnf`, pending leave requests after LWD are found via `.eq("status", "pending")` (not nonexistent `"applied"`).
   - Each request is auto-withdrawn with a `leave_request_events` entry and `syncRequest(db, req.id, "withdrawn")` updating `visible_status` and attendance entries.
3. **Attendance supersede for 1-tap punch**:
   - Added `punchAttendance` server function in `src/lib/approvals.functions.ts`.
   - Validates self, today in IST, locked payroll periods.
   - Guards against clobbering pending/applied leave (throws with clear actionable message).
   - Supersedes approved leave with a withdrawal event and `syncRequest(db, approvedReq.id, "withdrawn")`.
   - Wired `CockpitHome.handlePunch` to `punchAttendance`.
4. **Attendance supersede for manager quick-mark**:
   - Enhanced `overrideAttendanceEntry` in `src/lib/approvals.functions.ts` to automatically detect attached leave requests (passed or in DB) and supersede them with withdrawal event + `syncRequest`.
   - Wired `TodayStatus.recordAttendance` to call `overrideAttendanceEntry`.
5. **Verification**:
   - Added test suite in `tests/unit/batch1-high-severity.test.ts` covering all 4 fixes.
   - `bun test tests/unit tests/integration tests/perf` passes 105/105 tests cleanly.
