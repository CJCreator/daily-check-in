# Audit attendance marking and self-service windows

Type: research
Status: resolved
Blocked by: none

## Question

Does attendance recording behave correctly across all paths? Trace: 1-tap Home Hero mark (present/WFH) → direct vs approval-required codes → Mark Attendance screen (team marking for leads/managers/HR) → Manager Attendance Override for past un-marked dates → Same-Day Attendance Window enforcement (Asia/Kolkata) → the "Unmarked (Contact Manager)" past-date lockout. Look for: windows enforced inconsistently between client and server, overrides permitted after payroll generation, mark-then-edit races, join-date/exit-date boundary handling.

## Answer

### F1 — HIGH: 1-tap punch overwrites an attached leave day with no guard

`CockpitHome.handlePunch` (`src/components/home/CockpitHome.tsx:115-140`) upserts `attendance_entries` (`onConflict: "employee_id,date"`, `approval_state: "approved"`, `leave_request_id: null`) with **zero checks**: not for an existing entry, not for an attached pending/approved leave request. An employee who applied for leave and then taps "Mark Present" silently overwrites their Applied/Approved-leave day; when the request later approves, `syncRequest` flips the entry back to the leave code — the day flip-flops by write order. The DB's `can_edit_attendance` (migration 0013) permits employee self-edit for today, so nothing blocks it server-side either.

### F2 — HIGH: Overwritten leave days strand the request (no exit)

`mark.tsx` refuses to touch a day with `leave_request_id` or `approval_state: "applied"` (`mark.tsx:157-168`) and `withdrawLeaveRequest` only works while `status === "pending"` — but an **approved** request whose entry was overwritten by F1 can no longer be withdrawn (status is terminal) and its entry no longer matches its code. Neither `CockpitHome` nor `TodayStatus` supersedes/closes the request the way Report's `overrideAttendanceEntry` properly does (event + `syncRequest(..., "withdrawn")`). Result: an approved request permanently out of sync with the visible day.

### F3 — MEDIUM: Manager quick-mark in TodayStatus has the same hole, minus the supersede

`TodayStatus.recordAttendance` (`src/components/home/TodayStatus.tsx:70-85`) upserts over any team member's day with no existing-entry check and no leave-request supersession (no event, no `syncRequest`) — a manager "1-click record on behalf of an un-marked member" (the documented cockpit flow) silently strands any attached request and clobbers a marked day. Report's `overrideAttendanceEntry` is the correct pattern; the two flows disagree.

### F4 — MEDIUM: Four surfaces compute "today" in device-local time

`isoDate(new Date())` instead of `getTodayInIst()` — violating the Operational Timezone convention — in: `HomeHero.tsx:42` (dead code), `TodayStatus.tsx:35`, `requests.tsx:52` (leave-form defaults), `report.tsx:477` (the `date <= today` edit gate). Between 00:00 and 05:30 IST on a UTC-negative device, TodayStatus writes to yesterday, the requests form pre-fills yesterday, and report's edit gate is off by a day. `mark.tsx`, `AppShell`, `WorkClock`, CockpitHome use IST correctly — the codebase disagrees with itself.

### F5 — LOW: HomeHero is dead code carrying the Alumni Vault UI

`HomeHero` is exported but rendered nowhere (`home.tsx` renders `CockpitHome` + `ApprovalInbox` + `TodayStatus`). Its F&F/relieving-letter download UI (Alumni Vault per CONTEXT.md) exists nowhere else — the only loss if deleted. Decide: route it for settled alumni or delete it.

### Flow shapes verified sound

- Mark Attendance screen guards correctly: IST window, LWD cutoff, settled-account block, applied-entry conflict, future-date rule, optimistic rollback on error.
- DB RLS (`can_edit_attendance`, migration 0013) enforces the same-day window for employees in IST, role-scoped edit rights, and the finalized/published payroll lockout — the strongest layer is correct.
- Report override (`overrideAttendanceEntry`) is the model citizen: scoping, payroll lockout, explicit leave-request supersession with audit event.
- Past-date lockout + manager override split matches the documented "Unmarked (Contact Manager)" convention.
