# Findings register, round 6 (cross-role and cross-flow interactions, run live): F87–F103

Continues rounds 1–5 (F1–F86). Same severity scale. Everything here was run through the real login form on the local Supabase stack from round 5 (26 seeded users), with database state read back after each step. Nothing touched the live project.

Roles used: employee Rohan (Frontend Platform), his team lead Arjun, manager Vikram (Rohan's skip-level manager), HR admin Kavita, plus seeded leavers Harish (settled), Pooja (offboarded from the People page during the run). Flows: leave request → team lead → manager/HR → attendance → payroll; reject; withdraw; skip-level override; attendance correction; 1-tap punch; role and team-lead appointment; two offboarding paths; alumni access; the HR admin's own leave.

## P0

### F87. Employee-submitted leave loses its approvers, its audit trail, its attendance entry and its notifications

- **Symptom (live).** Rohan (employee) submitted Casual Leave for 2026-09-30. The chain for his team is Team Lead → HR. The request landed straight on stage 2 (HR); the Team Lead (Arjun) saw "All caught up" and only saw it under "Other requests in progress"; the manager saw nothing; no notification was created for anyone (latest notifications were all older seed/sweep rows); the request had **zero** `leave_request_events` (no "submitted", no "skipped"); and **no attendance entry** was created for that day.
- **Cause.** `submitLeaveRequestRangeCore` (`approvals.functions.ts`) runs everything with the caller's own database session (`db = supabase ?? admin`). Under that session (verified with Rohan's own token):
  - Rohan can read only his own `employees` row (`can_view_employee`), so the approver lookup (`stageApproverUserIds` → `userIdsForEmployees`) finds nobody for the Team Lead and manager stages, treats them as unstaffed and skips them.
  - `leave_request_events` has no INSERT policy for `authenticated`: an insert returned **HTTP 403**, so "submitted" and "skipped" events are never written.
  - `attendance_entries` insert for a future date returned **HTTP 403** (same-day rule), so the pending-leave entry is never written.
  - The `notifications` insert is refused too, so approvers are never told.
    All the write results are ignored, so the employee sees "Leave request submitted for approval".
- **Why tests miss it.** The unit and integration suites run against an in-memory database with no RLS (see F31, F70).
- **Fix.** Do the approver lookup, event writes, entry upsert and notifications with the admin client after validating the caller (as `decideLeaveRequest` and `punchAttendance` already do), check every result, and add a test against a real database with a plain employee token.

### F88. Approved leave never reaches attendance, so payroll charges Loss of Pay for it

- **Symptom (live).** HR approved Rohan's Casual Leave for 2026-09-16 (a past day). The database has no attendance entry for that day. The September draft payslip for Rohan reads: present 3, week-offs 6, **casual leave 0**, **loss of pay 12**, payable 9, gross 18,000 on a 60,000 base. His approved day is counted as unmarked. His leave balance was still deducted (used 3 → 4 → 5 across the approvals I ran), so he is penalised twice.
- **Also.** The Report, the Mark calendar and the Home matrix show nothing for approved leave days. The toast after approval says "Approved — the day now shows in its code colour", which is false.
- **Cause.** Follows from F87: `syncRequest` only updates existing entries by `leave_request_id`; nothing creates the entry once the request is approved. Same for skip-level approvals and the sweep's auto-approvals.
- **Fix.** Create or upsert the entry (admin client) at submission and on approval, and add an end-to-end test: request → approve → payroll counts a leave day.

## P1

### F89. Team Lead and manager are bypassed; the screens contradict each other

Live symptoms of the same cause as F87:

- Every employee request skips the Team Lead. The skip-level override then notifies the Team Lead about "a leave request … via skip-level override" for a request they never saw.
- The employee's list says "Waiting for first sign-off" although stage 1 was skipped, and a manager viewing the request sees the HR step as "No approver available" while HR is shown as Kavita Rao to HR.
- My Requests says "Approved by manager" for an approval made by HR, because the employee cannot look up the approver's name and the code falls back to the word "manager".
- On the Home cockpit "Pending Approvals" counts the viewer's own requests (see F84).

### F90. Rejecting from the Approvals page needs no reason

On `/approvals`, clicking "Reject request" rejected Rohan's request immediately: no dialog, no confirmation, and the event has no comment (`rejected/hr_admin/<no comment>`). `CONTEXT.md` says every rejection must be individual or carry an explicit reason. The Home inbox has a reason dialog, so the two screens disagree; the server accepts a reject without a comment (F43). The employee is told only "Your leave request … was rejected."

### F91. Sick Leave cannot be applied for at all with the seeded approval chain

The seed's Sick Leave chain has one stage (Team Lead). The app's own `validateChain` rejects it ("a chain cannot end in a Team Lead stage"), so every employee who submits Sick Leave gets that error (live). Either the seed or the validation is wrong, and any organisation with such a chain has a leave type nobody can use. The seed also violates the earlier decision recorded in the flow-logic audit ("no TL-only final chains").

### F92. The HR admin's own leave has no approver

HR applied for leave. Both chain steps (Team Lead, Manager) show "No approver available"; the request is not in HR's "Waiting for your decision" (own requests are excluded) and is listed only under "Other requests in progress" with "Auto-approves in 3 day(s)". It will approve itself by timeout with no human review. The documented fallback is HR sign-off, and HR cannot sign off their own request.

### F93. Team Lead appointment has no validation and can disagree with the role

Live: HR appointed Rohan (role `employee`, member of Frontend Platform) as lead of the "General" team. The UI accepted it with no check that the person is a member, holds the Team Lead role or leads no other team, and no audit row or notification was written (only the role change is audited). Conversely, setting Ananya's role to Team Lead left her leading nothing. Because the database uses `teams.lead_employee_id` alone for view and edit rights (`can_view_employee`, `can_edit_attendance`), an employee-role person named as lead gains attendance-edit rights over that team. Roles are also single-valued in the UI (the Role select replaces the role), so the "multi-role" and "persona switcher" behaviour in `CONTEXT.md` cannot be set up from the app.

### F94. Offboarding from the People page does not end access (verified)

The dialog promises "Active authentication sessions and passwords will be immediately terminated." After confirming: `active = false`, `exit_date` set, `offboarding_status` still `active`, no settlement, `auth.users.banned_until` empty. The offboarded employee could still sign in, saw the full menu and punched attendance ("Checked in at Office"). Leave past the last working day was correctly refused. This confirms F57.

### F95. Alumni Vault: the screen shows the work cockpit, and the API still accepts writes (verified)

Signed in as Harish (settled and archived): the nav says "Alumni Vault" but `/home` shows "My Day" with live "Check In: Office" and "Remote (WFH)" buttons and no settlement statement, relieving letter or no-dues download (F55). The buttons are refused ("Account has completed settlement") but still shown. With his own token an insert into `work_sessions` returned **HTTP 201** (no exit check on that table), while an attendance insert correctly returned 403. He can also read his settlement through the API but has no screen for it.

## P2

### F96. Attendance corrections leave no record and tell nobody

The team lead set Rohan's unmarked 2026-09-18 to Present (worked, "Attendance updated"). Afterwards: `created_by` is empty, no `audit_logs` row exists, no leave-style event exists, and Rohan received no notification. Payroll-relevant edits by team lead, manager or HR have no who/when. In the same session the team lead set **their own** past unmarked day (09-16) to Present, so the self-edit gap (F26) is confirmed live.

### F97. Employees can request leave for past dates

Rohan's request for 2026-09-16 (already past) was accepted and routed normally. It sidesteps the "past days are locked; contact your manager" rule, and with F88 it produces Loss of Pay even after approval.

### F98. Opening the Approvals page runs the sweep and changes requests

Seeded pending requests were auto-approved (with "auto-approved past your stage" notifications to the team lead, manager and HR) the moment the first approver opened `/approvals`. This confirms F42/F60: reading a page has side effects, and the approval history shows an `auto_approved` event by role `hr_admin`.

### F99. Seed data is internally inconsistent in ways the flows expose

- Rohan's seeded request for 2026-09-22 is `approved` but its attendance entry is `applied` and not linked to the request.
- Tanya (clearance pending) and Gaurav (notice period) have no settlement row, so the pipeline shows a stage with nothing to clear; Rahul (settlement drafted) has net settlement 0.00 and gratuity 0.
- The payslip vault for the settled alumnus says "No published payslips available yet".

## P3

### F100. Mark screen shows options for a locked day

For a past unmarked day the employee's dialog explains "Locked … contact your Team Lead" and still lists every status button, which the client then refuses.

### F101. A React warning appeared during the run

"Can't perform a React state update on a component that hasn't mounted yet" (a side effect in render) was logged once while browsing as HR. I could not tie it to a file.

### F102. Approver names hidden from employees

Because employees can see only their own row, the request history and step list cannot name the Team Lead or manager (see F89). Names for approvers should come from a server function.

### F103. Correction to round 5 (F82)

The Report grid cells do carry labels ("Rohan Joshi 2026-09-18: Not marked") and a "·" glyph for missing days. The tab-stop count (about 790) stands; the "no names" concern applied only to the Mark calendar.

## Checked and working across roles

- Employee → HR: approval sets the request to approved, records an `approved / hr_admin` event, deducts one day from the balance, and notifies the employee ("Your leave request for 2026-09-30 was approved").
- Skip-level override: recorded as `skip_level_override / manager`, notifies the employee and the bypassed team lead, deducts the balance.
- Withdraw: the withdrawn request disappears from HR's queue; the status and event are correct.
- Reject: state, event and employee notification are correct (apart from the missing reason, F90).
- 1-tap punch creates the attendance row and a work session.
- The employee's same-day and past-day rules hold at the database (past-date write returned 403).
- Role change is audited (`set_employee_role`) and replaces the previous role.
- An offboarded employee cannot request leave beyond the last working day; a settled alumnus's punch is refused.
- Route guards held for employee, team lead, manager, HR and alumnus.
