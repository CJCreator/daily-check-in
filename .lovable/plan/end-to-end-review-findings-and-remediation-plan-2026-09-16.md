# End-to-end review: findings and remediation plan

Reviewed against the live app and the live database (2 employees, 1 team, 3 leave
requests, 1 published payroll run, 9 attendance codes, 3 approval routes).
No code was changed — plan mode. Everything below, including the small fixes,
is listed here for approval.

## 1. Findings by flow

**1. New employee lifecycle — inconsistent**
Onboarding, pending status, first-login activation and role-based landing all work;
there is no employee profile view, and the "pending first login" chip on the
onboarding screen is hardcoded rather than read from the record.

**2. Bulk onboarding lifecycle — inconsistent**
Template, validation preview, partial commit and reporting/skip-level/HR-contact
resolution all work and save correctly. But the carefully written welcome email
copy is never actually sent (the platform's default invite mail goes out instead),
announcement emails send nothing by email at all, and the hierarchy fields are only
visible in a hover tooltip on the people list.

**3. Standard leave request, approved normally — broken**
The approval path itself is correct, but an employee can mark an ordinary status on a
day that already has a leave request; the day is silently overwritten and the request
is orphaned. This has already happened in live data: a Casual Leave request for
15 Sep 2026 is marked approved while that day shows "Present". Separately, the
calendar refuses to open future dates at all, so the "apply for future leave" path the
error message points at cannot be reached.

**4. Stage with no active approver — inconsistent**
Skipping works and is written into the request history. However, when every stage gets
skipped the request is marked Approved with no human ever deciding it — this happened
to the 15 Sep request in live data. Correct per the current rule, risky as policy.

**5. Escalation / auto-timeout — inconsistent**
The sweep logic, audit events, notifications and the authenticated daily job are all
correct and the schedule is active, but the job-run log is completely empty, so there is
no evidence the nightly sweep has succeeded since the recent backend restore. Also,
when the in-app sweep auto-approves a day, the calendar and report keep showing it as
neutral until the page is reloaded.

**6. Skip-level override — clean**
Works independently of the route, finalises immediately, is logged distinctly and is
visible to the employee. One cosmetic flaw: the audit row always records the actor's role
as "Manager", even when an HR/Admin performed the override.

**7. Rejected and withdrawn paths — clean**
Both close the request, update the day, and disappear from every approver queue.

**8. Full payroll cycle — inconsistent**
Blockers, overrides, frozen rules, calculation, finalise/publish locking, PDFs,
employee visibility and the publish notification are all correct. But an employee with
no salary on file is silently paid zero and published without warning — the live
published run contains exactly such a payslip. That same run also shows blank
PF/ESI/PT/TDS and zero basic wage because it predates the statutory fields.

**9. Team lead / manager / skip-level day-to-day — inconsistent**
Direct-URL access is properly blocked for every restricted screen (verified). The
approval queue decides who may act using role alone on the client; the server is
authoritative, so nothing leaks, but a same-role approver could be shown buttons the
server would refuse. The Holidays, Attendance Codes and Salary Rules screens exist and
are permitted but appear in no menu — reachable only by typing the address.

**10. Multi-role person — inconsistent**
Someone with several roles gets a single clean menu and home screen (highest role wins,
no duplication), but it is highest-role-wins rather than a true union, so a
manager-specific item would be lost for a manager who is also HR/Admin.

**11. Codes and salary-rule changes mid-flight — clean**
Rule changes are frozen into each run at creation and published runs are immutable at
the database level; changing a code's approval flag affects only new entries.

## 2. Remediation plan (highest impact first)

**Batch A — Attendance/leave collision (data correctness).**
Root cause: the Mark screen writes days directly without checking for an existing
leave request, and the Report's direct edit does the same. Covers flow 3, plus the
one bad day already in the data.

**Batch B — Payroll safety rails.**
Root cause: missing salary is treated as zero instead of as a blocker. Covers flow 8,
including what to do about the already-published zero payslip and the older run whose
frozen rules predate the statutory fields.

**Batch C — Automatic approval without a human.**
Root cause: a skipped stage counts as an approval, so an all-skipped route self-approves.
Covers flow 4 and the policy decision behind it.

**Batch D — Scheduled job assurance.**
Root cause: nothing surfaces whether the nightly sweep ran. Covers flow 5's empty job log
and the after-sweep stale calendar.

**Batch E — Navigation and reachability.**
Root cause: screens added without menu entries, and highest-role-wins menus. Covers
flows 9 and 10, plus the unreachable future-leave path from flow 3.

**Batch F — Emails and status/hierarchy display.**
Root cause: the welcome copy is bypassed by the platform invite, and announcements have
no verified sender. Covers flow 2 and the profile/status display gaps in flow 1.

**Batch G — Cosmetic and audit polish.**
The override audit always says "Manager"; the hardcoded pending chip; queue buttons shown
to approvers the server would refuse. Covers flows 1, 6 and 9.

## 3. Scope of each follow-up prompt

- **A**: Block or explicitly supersede an existing leave request when a day is re-marked
  (both employee marking and approver report edits), and repair the one mismatched day.
- **B**: Treat a missing base salary as a payroll blocker before calculation, decide how
  to handle the already-published zero payslip, and confirm how older runs display
  statutory fields.
- **C**: Decide whether an entirely skipped route should auto-approve, fall back to
  HR/Admin, or park as pending, then make the history and status say so plainly.
- **D**: Verify the nightly sweep actually runs, record every run (including no-ops), and
  refresh the calendar and report after an automatic approval.
- **E**: Give Holidays, Attendance Codes and Salary Rules proper menu entries, make the
  menu a true union for people with several roles, and either allow future leave
  applications from the calendar or correct the message.
- **F**: Send the written welcome copy (or drop it), set expectations for announcements
  until a sender domain is verified, and give each employee a profile view showing
  status, reporting manager, skip-level manager and HR contact.
- **G**: Record the real role on skip-level overrides, derive the pending chip from the
  record, and hide decision buttons the server would reject.

## Technical notes

- Collision: `src/routes/_authenticated/mark.tsx` `save` upserts on `employee_id,date`
  with `leave_request_id: null`, with no guard equivalent to the one in `clear`;
  `src/routes/_authenticated/report.tsx` `setCode` writes `approval_state: "approved"`
  without going through `syncRequest`.
- Auto-approval: `"skipped"` is in `APPROVING_ACTIONS` in `src/lib/approval.ts`;
  `findActionableStage` in `src/lib/chain-flow.server.ts` returns `null` when all stages
  are skipped and `submitLeaveRequest` then syncs to `approved`.
- Payroll: `payroll.functions.ts` passes `Number(employee.base_salary ?? 0)` into
  `computePayslip`; `runBlockers` in `blockers.server.ts` only considers applied leave.
- Job log: `cron.job` id 2 is active at `15 1 * * *` against the stable project URL;
  `public.cron_job_runs` has zero rows.
- Nav: `/holidays`, `/codes`, `/salary-rules` are permitted by `canReachPath` but absent
  from `NAV_BY_ROLE`; `primaryRole` picks max rank rather than unioning nav items.
- Queue: `requestsAwaiting` filters by role only; `canActOnStage` re-checks team
  ownership server-side, and RLS (`can_view_employee`) already scopes rows, so this is
  presentation-only.
- Confirmed safe: route guards in `_authenticated/route.tsx`, `base_salary` column
  revoked from `authenticated`, payslip RLS restricted to HR or owner-when-published,
  published-run immutability triggers.
