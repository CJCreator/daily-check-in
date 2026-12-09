# Findings register

All 190 findings from the 2026-12-09 design and UX audit, sorted by severity, then ID.
Counts: Critical 1, High 11, Medium 102, Low 76.

Paths are under `src/` unless shown otherwise. The user impact of each Critical and High finding is in [AUDIT.md](./AUDIT.md#3-findings-register).
For Medium and Low findings the impact was not recorded as a separate field. Some Issue entries imply it; many don't.
"Assumption" marks something inferred from code but not confirmed by running the app.

| ID | Area | Severity | Dimension | Evidence | Issue | Recommended fix |
|---|---|---|---|---|---|---|
| EMP-01 | Employee lifecycle | Critical | States,UX | features/offboarding/SettlementDialog.tsx:76 guard vs footer :516-541 (`activeCalculation.prepared_by_user_id` at :538 unguarded); useOffboarding.ts:152 null init; openSettlementInspector :331-354 opens modal before computeDraft resolves and never clears previous calc | First open → TypeError crash; later opens show previous person's figures with live buttons → could prepare/confirm wrong employee's F&F | Null-guard footer, reset calc on open, disable footer while loading, e2e test |
| C-01 | Colour contrast (all) | High | Colour, A11y | text-destructive (35 uses) e.g. CockpitHome.tsx:533,560; LeaveBalanceSummary.tsx:108 | Red text using the button colour fails AA: dark 3.00–3.08, light on red tints 4.06–4.41 | Swap to text-destructive-text (passes 6.0–7.3 everywhere) |
| C-05 | Colour contrast (all) | High | Colour | OffboardingPipeline.tsx:206; ImpactDialog.tsx:66; holidays.tsx:425 | Emerald text with no dark variant: 2.28–3.44 in dark mode | success-text token (12.5+ dark) |
| DAY-01 | Home, attendance & leave | High | UX/bug | components/leave/LeaveRequestSheet.tsx:170-173 vs :464 | CONFIRMED: half-day Requested tile showed 1d while projection used 0.5. Fixed in PR #4 [re-checked 2026-12-09] | Show effectiveRequestedDays |
| DAY-22 | Home, attendance & leave | High | Resp | WaitingSection.tsx:343-406 | CONFIRMED (widths estimated from classes, not measured): action group has no wrap; LWP label + 3 nowrap buttons need ~390px in a ~310px card, pushing Approve off-screen on phones. LWP checkbox shows on every card [re-checked 2026-12-09] | Stack actions |
| DAY-24 | Home, attendance & leave | High | UX | WaitingSection.tsx:437-443; approvals.tsx:60 | CONFIRMED, worse: one shared comment state; the 'A' shortcut also sent it. Fixed in PR #4 [re-checked 2026-12-09] | Per-request comment + label |
| DAY-28 | Home, attendance & leave | High | UX | routes/_authenticated/requests.tsx:425-434,581-592,222 | CONFIRMED: server supports cancelling approved leave (requestCancellation) but Withdraw only renders for pending requests, so employees can't reach it [re-checked 2026-12-09] | "Request cancellation" |
| EMP-02 | Employee lifecycle | High | UX,Copy | components/EmployeeProfileDialog.tsx:325-346 vs lib/employees.queries.ts:45-53 (base_salary, tax_regime deliberately excluded) | CONFIRMED: profile dialog never received salary; always 'Not configured' / 'New Regime'. Fixed in PR #4 [re-checked 2026-12-09] | Fetch via HR-only fn or remove block |
| EMP-03 | Employee lifecycle | High | UX | EmployeeProfileDialog.tsx:336 vs onboard.tsx:387 | CONFIRMED: 'Salary Effective Date' showed join_date. Row removed in PR #4 [re-checked 2026-12-09] | Real date or drop |
| EMP-04 | Employee lifecycle | High | UX,Copy,Colour | SettlementDialog.tsx:540 → ImpactDialog.tsx:31,105,133,161,163; useOffboarding.ts:246 | CONFIRMED: the Prepare step shows 'Permanent & Irreversible' though nothing locks (status stays draft); same green button for prepare and lock; '90-day' hard-coded while alumni_portal_days is editable [re-checked 2026-12-09] | Stage-aware copy; destructive styling; read setting |
| EMP-07 | Employee lifecycle | High | States,A11y | ClearanceDialog.tsx:61-108 | CONFIRMED, worse: clearance select shows a stale value (calculation never refetched); every blur on recovery saves even if unchanged, writes audit and resets prepared_by_user_id, voiding a prepared settlement; empty saves 0; no labels [re-checked 2026-12-09] | Optimistic update; explicit save; labels |
| EMP-10 | Employee lifecycle | High | UX | routes/_authenticated/employees_.bulk-salaries.tsx:82-97; BulkUploadFlow.tsx:224-229 | PARTLY RIGHT: a review step exists, but there's no final confirm, no old-vs-new salary view, the update overwrites, and the audit has no old values [re-checked 2026-12-09] | Confirm with count + delta |
| ADM-02 | Settings & admin | Medium | UX | features/retention/PolicyRow.tsx:214-227 | Retention row Save can switch Archive→Purge silently | Inline warning + affected count |
| ADM-04 | Settings & admin | Medium | Copy | RetentionScreen.tsx:94-103; PurgeDialog.tsx:54-56 | "set in the database", "our working assumptions", "cold storage" | Plain bullets |
| ADM-06 | Settings & admin | Medium | Copy | DataRequestsScreen.tsx:498-505,571-575 | "apply the database update (0137)" dead end | "Not switched on yet. Contact support." |
| ADM-07 | Settings & admin | Medium | A11y,Resp | DataRequestsScreen.tsx:115,155,265 | Textarea in 6-col table; identical aria-labels per row | Include requester name; stack on mobile |
| ADM-08 | Settings & admin | Medium | UX | DataRequestsScreen.tsx:314-344 | Retention-years save no confirm/impact | Show affected count |
| ADM-09 | Settings & admin | Medium | Copy | features/access/PermissionMatrix.tsx:44-47 | Raw keys "roles.assign" as labels | Plain names first |
| ADM-12 | Settings & admin | Medium | UX | RoleChangeDialog.tsx:138-148,176-188 | Granting Admin same weight as Team Lead | Stronger warning; destructive revoke |
| ADM-14 | Settings & admin | Medium | UX | audit-log.tsx:27-32; data-requests.tsx:31-34; data-retention.tsx:30-32; go-live.tsx:30-32 | Permission-denied dead end; blank page while loading | Shared AccessDenied w/ next step; skeleton |
| ADM-15 | Settings & admin | Medium | UX | settings_.organization.tsx:56,116-123; codes.tsx:155-162 | "Only HR/Admin" flashes while loading | Gate on loaded |
| ADM-16 | Settings & admin | Medium | UX | settings_.organization.tsx:148; TabSaveBar.tsx:19-31; policies.tsx:47-80,75 | Unsaved-changes guard inconsistent; policies dirty flag guessed via button-text regex | Shared dirty guard, clear on success |
| ADM-17 | Settings & admin | Medium | Copy/legal | settings_.organization.tsx:223-225 | "Compliant with Indian statutory payroll standards" claim | "Supports PF, ESI and PT calculations" |
| ADM-20 | Settings & admin | Medium | A11y | locations.tsx:178-186; codes.tsx:292-295 | Disabled-button reason only in title | Visible helper text |
| ADM-21 | Settings & admin | Medium | A11y | system-health.tsx:139-180 | PARTLY RIGHT: tabs lack role=tab, aria-selected and arrow keys; the pulsing dot adds 'unhealthy' with no text (the tab itself has a text label) [re-checked 2026-12-09] | Shared Tabs + text |
| ADM-22 | Settings & admin | Medium | Copy | system-health.tsx:31-35,133-136; DbHealthTab.tsx:177,387 | "Approval Sweeps", "RUM", SQL output for HR | Advanced section, plain names |
| ADM-24 | Settings & admin | Medium | UX | GoLiveScreen.tsx:121-123; CheckRow.tsx:186-192 | "Ready" with no next action; "cutover" jargon | Explain + next step |
| ADM-26 | Settings & admin | Medium | A11y | AuditLogTable.tsx:248-256; AuditFiltersBar.tsx:311 | Identical "Show details" links, 11px; table-name placeholders; free-text filters | aria-label; dropdowns |
| AUTH-01 | Sign-in & app shell | Medium | UX,A11y | auth.tsx:80,100; set-password.tsx:181,198; mfa.tsx:141 | PARTLY RIGHT: errors on sign-in, set-password and MFA are toast-only with no inline error, aria-invalid or describedby; raw Supabase text shown (MFA adds a friendly prefix) [re-checked 2026-12-09] | Inline role=alert error, plain-language mapping |
| AUTH-02 | Sign-in & app shell | Medium | UX,States | set-password.tsx:269-276,146-157 | Password rules checklist static; mismatch only after submit | Live per-rule pass/fail with text |
| AUTH-06 | Sign-in & app shell | Medium | Resp,A11y | auth.tsx:171-175 | "Forgot password?" ~14px high, text-[11px] at sm+ (fails 2.5.8) | min-h-6, text-xs |
| AUTH-07 | Sign-in & app shell | Medium | UX | auth.tsx:51,76-78 | Reset-email confirmation toast only | Persistent "check your email" panel |
| AUTH-08 | Sign-in & app shell | Medium | UX,Nav,Copy | mfa.tsx:282-284 | CONFIRMED: lost authenticator text cites an unlinked 'admin recovery runbook'; no contact or reset path [re-checked 2026-12-09] | Named contact/route; recovery codes |
| AUTH-09 | Sign-in & app shell | Medium | UX,A11y | mfa.tsx:127-148 | Wrong code clears field, toast only | Inline error, keep focus |
| AUTH-11 | Sign-in & app shell | Medium | Polish | mfa.tsx:36-44,192 | Bare "Loading…" no role=status; no "Copy key" for phone users | Copy button, status role |
| AUTH-12 | Sign-in & app shell | Medium | A11y,Nav | AppShell.tsx:511-526 | Nav drawer Radix Dialog without Portal/Overlay; duplicate Esc handlers; no scroll lock | Use shared Sheet |
| AUTH-13 | Sign-in & app shell | Medium | Nav | AppShell.tsx:353-366,632-646,588 | Two controls open same drawer on mobile; aria-label ≠ visible label (2.5.3); pb-20 until lg though bar hidden at md | One entry; label-in-name; align padding |
| AUTH-17 | Sign-in & app shell | Medium | A11y,Copy | AppShell.tsx:671-718 | Idle countdown not announced; Title Case vs sentence case | announce() at 60s/10s |
| AUTH-18 | Sign-in & app shell | Medium | Type | AppShell.tsx:423,464,492,528,624; NotificationBell.tsx:118,175; notifications.tsx:88 | text-[11px] for real content | Min text-xs token |
| AUTH-20 | Sign-in & app shell | Medium | States | NotificationBell.tsx:182-190; notifications.tsx:101 | "No notifications yet" shown while loading | Skeleton + retry |
| AUTH-21 | Sign-in & app shell | Medium | A11y | NotificationBell.tsx:168-172 | Unread shown by tint/weight only (1.4.1) | sr-only "Unread" / dot+text |
| AUTH-22 | Sign-in & app shell | Medium | States | notifications.tsx:41-45 vs NotificationBell.tsx:75-88 | Page mark-read not optimistic, silent error | Shared hook, error toast |
| AUTH-29 | Sign-in & app shell | Medium | Copy | ErrorBoundary.tsx:155-158,215-218; HealthGate.tsx:89-92 | Jargon ("health probe"), unverified "data intact" claim; role=alert + aria-live=polite together | Plain copy, one live role |
| AUTH-30 | Sign-in & app shell | Medium | Copy | profile.tsx:83-84 | Raw ISO dates | Shared formatter |
| AUTH-31 | Sign-in & app shell | Medium | Nav | profile.tsx:50-60,99-102; EmployeeProfileDialog | Two profile surfaces; "Ask HR" with no action | Merge; change-request link |
| AUTH-32 | Sign-in & app shell | Medium | Layout,Polish | route.tsx:142,157 vs AppShell.tsx:349,584-589 | Skeleton header/width ≠ real shell → layout shift | Match dimensions |
| C-02 | Colour contrast (all) | Medium | Colour, A11y | styles.css:109-110,146-147 (--border, --input) | Input borders 1.19–1.31 vs surface; need 3:1 where the border is the only cue (1.4.11) | v2 --input light oklch(0.655 0.01 250), dark oklch(0.50 0.02 260) → 3.03–3.32; keep --border |
| C-03 | Colour contrast (all) | Medium | Colour | features/tax/components/DeclarationForm.tsx:993 | White on emerald-600 button 3.67 | Use Button default variant (or emerald-700, 5.37) |
| C-04 | Colour contrast (all) | Medium | Colour | ImpactDialog.tsx:82,114; OffboardingPipeline.tsx:199; SettlementDialog.tsx:311,374,381,405,445 | rose-600 text 4.31 light / 4.10 dark (no dark variant) | destructive-text token |
| C-06 | Colour contrast (all) | Medium | Colour, A11y | CommandPalette.tsx:226; DbHealthTab.tsx:51,89,111,310,316; SweepsTab.tsx:27,42,54; OffboardingMetrics.tsx:15,30,60; my-payslips.tsx:420 | Status icons in amber/emerald/sky-500 on light surface 2.05–2.59 (fail 3:1 when icon is sole cue) | *-text tokens for meaning-carrying icons |
| DAY-02 | Home, attendance & leave | Medium | UX | LeaveRequestSheet.tsx:483-490,537 | Over-balance warning doesn't say consequence (LOP) | State outcome |
| DAY-03 | Home, attendance & leave | Medium | UX, data | routes/_authenticated/mark.tsx:130,171-189 (no slot, no confirmCancelLeave); lib/approvals.functions.ts:2135 punchAttendance (entry + one work session per day), :2339 clearAttendanceEntry (deletes entry only, never touches work_sessions); components/home/CockpitHome.tsx:719 | WAS WRONG twice: both screens share punchAttendance, and clearing today already checked the person out (closeTodaysOpenSession). Real gap: the Attendance page lacked half-day choice and the approved-leave confirm. Fixed in PR #4 (Clear removed per owner) [re-checked 2026-12-09] | Done in PR #4 |
| DAY-04 | Home, attendance & leave | Medium | Copy | DayDialog.tsx:64-74 | "Past days are locked" then offers correction | Reword |
| DAY-05 | Home, attendance & leave | Medium | UX | DayDialog.tsx:75-107 | Wrongly marked past day has no correction path | Offer correction for marked days |
| DAY-07 | Home, attendance & leave | Medium | A11y | DayDialog.tsx:136-159 | Code picker buttons: no focus ring, no aria-pressed, colour-only selection | Radio group / Button |
| DAY-08 | Home, attendance & leave | Medium | A11y | features/attendance AttendanceCalendar.tsx:124-143,181 | role=grid with one row; invalid ARIA grid | Row per week |
| DAY-09 | Home, attendance & leave | Medium | A11y/Colour | AttendanceCalendar.tsx:218-238; mark.tsx:505-506 | Pending day looks like unmarked; explained only in 11px text | Clock icon + legend |
| DAY-10 | Home, attendance & leave | Medium | Resp | AttendanceCalendar.tsx:201; mark.tsx:424 | 7×44px cells ≈332px; likely overflow at 320px (assumption) | min-w-0; move month nav |
| DAY-12 | Home, attendance & leave | Medium | UX | CockpitHome.tsx:335-337 | Regularization reason pre-filled, one-tap claim | Empty + placeholder |
| DAY-13 | Home, attendance & leave | Medium | Resp | CockpitHome.tsx:726-742,801-818; SlotSelector:84-122 | Slot/split buttons ~28px while Start Day 44px | 44px on all Home controls |
| DAY-14 | Home, attendance & leave | Medium | A11y | SlotSelector:84-122 | Slot buttons no aria-pressed/radio/focus ring | ToggleGroup |
| DAY-15 | Home, attendance & leave | Medium | A11y | CockpitHome.tsx:408-468; QueryState.tsx:38-48 | Punch feedback toast-only, no announce(); loading no role=status | announce + status role |
| DAY-17 | Home, attendance & leave | Medium | Copy | CockpitHome.tsx:157-172; ScheduleRail.tsx:149-172 | "Compliance Guardrail", "Contact lead" jargon/vague | "2 past days not marked" + link |
| DAY-20 | Home, attendance & leave | Medium | Colour | CockpitHome.tsx:590-613,792; ScheduleRail.tsx:155-169; home.tsx:51 | Tinted banners amber-900/amber-500/10, blue-900/blue-500/10, emerald-800/emerald-500/10 | Compute & tokenise |
| DAY-23 | Home, attendance & leave | Medium | UX/Copy | WaitingSection.tsx:345-360 | LWP checkbox on every request; LWP vs LOP vs Loss of Pay | Only when shortfall; one term |
| DAY-25 | Home, attendance & leave | Medium | A11y | WaitingSection.tsx:212-215,262-270,364-405 | Generic button names without employee/date | Contextual aria-label |
| DAY-26 | Home, attendance & leave | Medium | A11y | approvals.tsx:213-218; useApprovalsKeyboard.ts (not read) | J/K/A/R shortcuts may fire while typing (assumption) | Guard inputs |
| DAY-30 | Home, attendance & leave | Medium | A11y | requests.tsx:553-591,572 | Repeated "View history"/"Withdraw" without row context; animate-pulse Undo | Row aria-labels; drop pulse |
| DAY-32 | Home, attendance & leave | Medium | A11y | LeaveRequestSheet.tsx:262-306,342-356,365-436,517-521 | PARTLY RIGHT: no aria-pressed on preset/slot/category buttons and errors not announced or linked (true); 'inputs h-8' wrong on phones (Input is 44px under md). Missed: those raw buttons are ~32px on phones; group labels unnamed [re-checked 2026-12-09] | ToggleGroup, 44px inputs, aria-describedby |
| DAY-33 | Home, attendance & leave | Medium | Colour | LeaveRequestSheet.tsx:430-435 | Hard-coded #fff on code colour (calendar uses contrastText) | contrastText() |
| DAY-34 | Home, attendance & leave | Medium | UX | LeaveRequestSheet.tsx:152-157; leave-application.ts:44-61 | Excluded holidays/week-offs not listed | List skipped dates |
| EMP-05 | Employee lifecycle | Medium | Nav | features/employees EmployeesTable.tsx:586; InitiateOffboardingDialog.tsx:87-143 | CONFIRMED: row 'Offboard…' link carries no employee; HR must re-find the person [re-checked 2026-12-09] | ?employeeId= preselect |
| EMP-06 | Employee lifecycle | Medium | UX,A11y | InitiateOffboardingDialog.tsx:44 vs :91, :106, :179; useOffboarding.ts:105-112 | MIXED: (a) label points at a missing id, Low; (b) silent 50 cap, Low (search reaches all); (c) in-notice people listed by design but unlabelled, Low; (d) no last-day >= resignation check in UI, server or DB, reversed dates can create a notice recovery, Medium; (e) draft and selected employee persist after cancel and submit, Medium [re-checked 2026-12-09] | Fix all |
| EMP-08 | Employee lifecycle | Medium | States,UX | components/BulkUploadFlow.tsx:126-146,303-312 | CONFIRMED: failed bulk-upload rows stay 'Ready'; reason only in a passing toast; 'Update N' retries them silently [re-checked 2026-12-09] | Inline Failed + summary |
| EMP-11 | Employee lifecycle | Medium | UX | ProbationPanel.tsx:130-142 | Probation confirm immediate | Confirm/undo |
| EMP-12 | Employee lifecycle | Medium | UX,A11y | EmployeeEditDialog.tsx:95,514-516 | Cancel loses edits silently; window.confirm | Same dirty check; AlertDialog |
| EMP-13 | Employee lifecycle | Medium | Layout | EmployeeEditDialog.tsx (524 lines, sm:max-w-md) | Huge form in narrow modal | Sections/Sheet |
| EMP-14 | Employee lifecycle | Medium | UX | EmployeesTable.tsx:301-311,405-415; employees.tsx:292 | Selection survives filter → Notify hidden people | Prune or show hidden count |
| EMP-15 | Employee lifecycle | Medium | A11y | OffboardingPipeline.tsx:62-68,222-230,251-260 | Icon button title only; disabled reason hidden; unlabelled search | aria-label, visible reason |
| EMP-16 | Employee lifecycle | Medium | States,Copy | home/AlumniVault.tsx:75,99-103,162-181,240 | Error shown as "access expired"; raw ISO; jargon | Separate states, retry, plain copy |
| EMP-17 | Employee lifecycle | Medium | Nav | onboard.tsx:197-205; employees_.bulk-upload.tsx:97-105; documents.tsx:46-53; letters.tsx:28-35; employees.tsx:296-312 | Ungated buttons → dead-end denied pages | Gate; back path |
| EMP-18 | Employee lifecycle | Medium | Nav | EmployeeProfileDialog.tsx; employees.tsx:95; documents.tsx:63 | Profile no actions; no person deep links | Actions; employeeId in URL |
| EMP-19 | Employee lifecycle | Medium | UX | features/letters IssueLetterPanel.tsx:36,104 | Blocked letter still issuable in UI | !blocked in ready |
| EMP-20 | Employee lifecycle | Medium | Nav,Resp | documents.tsx:97-118; DocumentTable.tsx | No search picker; no mobile layout | Searchable; ResponsiveList |
| EMP-21 | Employee lifecycle | Medium | A11y | features/assets AssetDialogs.tsx:70,159; AssetRegister.tsx:185-200 | Labels w/o htmlFor; status Select commits instantly | Associate; confirm |
| GAP-01 | Approval steps, reports, work hours, holidays, policies | Medium | UX | components/policies/LeaveRulesPanel.tsx:209-217; ExitPolicyPanel.tsx:429-437 | CONFIRMED: leave rules and clearance checkpoints are hard-deleted on one click (HR-only, audited) [re-checked 2026-12-09] | Confirm (chains.tsx:468 pattern) |
| GAP-02 | Approval steps, reports, work hours, holidays, policies | Medium | A11y | features/work-hours DashboardGroups.tsx:54-57,135,215-217 | CONFIRMED: group headers in 3 places are clickable divs with no keyboard access or aria-expanded [re-checked 2026-12-09] | button aria-expanded |
| GAP-03 | Approval steps, reports, work hours, holidays, policies | Medium | A11y | HrWorkHoursDashboard.tsx:276-295,334-369 | Day arrows title only; view toggles no aria-pressed | Labels |
| GAP-04 | Approval steps, reports, work hours, holidays, policies | Medium | UX | HrWorkHoursDashboard.tsx:286,317-321 | "Refreshed" toast before refetch; empty date accepted | Toast after; validate |
| GAP-05 | Approval steps, reports, work hours, holidays, policies | Medium | Copy | HrWorkHoursDashboard.tsx:222-254; DashboardKpis.tsx:89 | "Telemetry", "Cockpit", "Ergonomics"; three titles | Plain titles |
| GAP-06 | Approval steps, reports, work hours, holidays, policies | Medium | Copy,Nav | chains.tsx:39-48,172,182,238,354-356; StagePanel.tsx:41 | chain/route/stage/step for one concept | "Approval steps" |
| GAP-07 | Approval steps, reports, work hours, holidays, policies | Medium | UX | chains.tsx:182-185 vs 357 | Intro contradicts dialog on who signs off | Fix intro |
| GAP-08 | Approval steps, reports, work hours, holidays, policies | Medium | UX | chains.tsx:272-275,313 | Empty default shown as "Default org route active" | Warning "no approver" |
| GAP-11 | Approval steps, reports, work hours, holidays, policies | Medium | UX,Copy | holidays.tsx:105-113,437-440 | "claimed successfully" though subject to approval | "Sent for approval" + Pending |
| GAP-12 | Approval steps, reports, work hours, holidays, policies | Medium | States | holidays.tsx:328-336 | "0 / 0 remaining" while loading/failed | Skeleton; hide for non-claimers |
| GAP-16 | Approval steps, reports, work hours, holidays, policies | Medium | UX | report.tsx:72-91,227-279 | Search writes URL per keystroke; exports no feedback/catch | Debounce; loading + error |
| GAP-18 | Approval steps, reports, work hours, holidays, policies | Medium | UX,Copy | ShiftPolicyPanel.tsx:54-105 | "Overtime Rules" title but only cap; no end>start check; Label + conflicting aria-label; no pay-impact note | Rename; validate |
| GAP-19 | Approval steps, reports, work hours, holidays, policies | Medium | UX | LeaveRulesPanel.tsx:89-119,245-361 | Raw code IDs; risky defaults; duplicates allowed (assumption); "Sandwich Rule" | Help text; block dupes |
| GAP-22 | Approval steps, reports, work hours, holidays, policies | Medium | A11y,Resp | features/work-hours EmployeeTable.tsx:234-237,336-352 | Icon title only; h-6 inputs; fixed ROW_HEIGHT 44 vs taller rows | aria-label; measure |
| PAY-01 | Payroll & money | Medium | UX irreversible | features/payroll/components/FinalizeDialog.tsx:90-103; RunToolbar.tsx:68-98 | PARTLY RIGHT: finalize has a confirm dialog with totals (not one click), but there is no reopen (DB trigger in migration 0087 blocks edits) and the dialog never says it's one-way. Publish needs a second person. Owner wants 'reversible until published': needs a new migration [re-checked 2026-12-09] | State reversibility; Reopen or strong warning |
| PAY-02 | Payroll & money | Medium | Copy | FinalizeDialog.tsx:79-82 | "validates attendance" vague; doesn't list what freezes | List frozen items |
| PAY-03 | Payroll & money | Medium | Copy | PublishDialog.tsx:44-46,69 | "PostgreSQL immutable", "database triggers abort" jargon | Plain wording |
| PAY-04 | Payroll & money | Medium | Consistency | PublishDialog.tsx vs payroll-runs.tsx:~777-795 | Two publish dialogs with different copy | One shared dialog |
| PAY-06 | Payroll & money | Medium | Type/INR | lib/payroll.ts:1737-1742 formatMoney (no ₹); lib/format.ts:97 formatRupees; my-payslips.tsx:~149 "₹0" | Three money formatters; ₹ inconsistent | One formatInr |
| PAY-08 | Payroll & money | Medium | A11y/States | PayslipTable.tsx:331-345,560-575 | PARTLY RIGHT: unlabelled raw number inputs save on blur; optimistic update + error toast exist (not silent), but no saving state, empty saves 0, the input keeps a rejected value after rollback, and the phone input is 28px [re-checked 2026-12-09] | aria-label, saving/saved state, shared Input |
| PAY-09 | Payroll & money | Medium | Target | PayslipTable.tsx:349-355 (28px), :595 (24px, title only) | Small unnamed icon buttons | aria-label, ≥32/44px |
| PAY-10 | Payroll & money | Medium | Dates | FinalizeDialog.tsx:51; PublishDialog.tsx:48; DeleteDraftDialog; ClaimsTable.tsx:176,191; my-payslips.tsx:324; RunToolbar.tsx:100 | Raw ISO dates mixed with formatted | formatDateIst |
| PAY-13 | Payroll & money | Medium | Layout | RunToolbar.tsx:60-165 | 8 actions one row; Delete next to Finalize | Group; Delete in overflow |
| PAY-14 | Payroll & money | Medium | States | RunToolbar.tsx:81,103 | Disabled Finalize/Publish with no reason | Inline reason |
| PAY-15 | Payroll & money | Medium | Nav | reimbursements.tsx:~60-100; approvals ReimbursementSection.tsx:33 | HR "All claims" can't approve, no pointer | Link/inline actions |
| PAY-20 | Payroll & money | Medium | Copy/legal | my-payslips.tsx:~393-400 | "complies with ... PF, ESI, PT governance rules" claim; acronyms undefined | Soften; glossary |
| PAY-22 | Payroll & money | Medium | UX | tax-declaration.tsx:~104-108; DeclarationForm.tsx:155-161,1038 | Lock after cutoff via fieldset only; Save enabled when pristine | Locked banner; disable Save |
| PAY-26 | Payroll & money | Medium | UX | salary-rules.tsx:~118-126,189,299 | PARTLY RIGHT: PF/ESI rates and ceilings save instantly with no confirm or before/after; errors are plain English (not raw); audit logs new values only [re-checked 2026-12-09] | Before/after confirm; toUserMessage |
| PAY-28 | Payroll & money | Medium | A11y | RuleFields.tsx:247,278,316,335,357 | Labels without htmlFor | Associate |
| ADM-01 | Settings & admin | Low | UX | codes.tsx:296 | PARTLY RIGHT: delete is one click with no confirm, but only unused codes can be deleted (UI disables, server refuses); it also deletes the code's approval chains [re-checked 2026-12-09] | Confirm dialog naming code |
| ADM-03 | Settings & admin | Low | Comp,A11y | PolicyRow.tsx:195-206 | Native <select> h-8 vs Radix Select elsewhere; disabled switch reason hidden | Shared Select |
| ADM-05 | Settings & admin | Low | UX | RetentionScreen.tsx:147-167 | Dry run → purge order not shown; disabled reason not tied | Numbered steps, aria-describedby |
| ADM-10 | Settings & admin | Low | A11y | PermissionMatrix.tsx:73-75 | aria-label on plain span "-" | Visible "No access"/sr-only |
| ADM-11 | Settings & admin | Low | Comp | RoleChangeDialog.tsx:96,108-116 | Always-disabled Grant for Employee; run-on reason text | Hide; one reason |
| ADM-13 | Settings & admin | Low | Nav | access.tsx:46-52 | Unauthorised ?tab= silently falls back | Note |
| ADM-18 | Settings & admin | Low | Nav,Copy | policies.tsx:22,35-40; system-health.tsx:31 | Brand "Attendance Tracker" vs "CheckInDaily"; "Approval Chains" jargon; settings scattered | One brand; settings hub |
| ADM-19 | Settings & admin | Low | Polish | features/holidays/HolidayDialogs.tsx:206-219 | Raw ISO date; dialog closes before success | Format; close on success |
| ADM-23 | Settings & admin | Low | Type | DbHealthTab.tsx, PerformanceTab.tsx, AuditLogTable.tsx:234-262 | text-[11px] widespread | ≥12px token |
| ADM-25 | Settings & admin | Low | Comp | GoLiveScreen.tsx:57-60,129 | role=status re-announces; Run again no spinner | Spinner |
| ADM-27 | Settings & admin | Low | UX | AuditLogScreen.tsx:28-56; AuditFiltersBar.tsx:378 | Export scope unclear | "Exports current filters" |
| ADM-28 | Settings & admin | Low | UX | policies.tsx:52-60 | No-access sentence with no next step | Shared AccessDenied |
| AUTH-03 | Sign-in & app shell | Low | A11y | set-password.tsx:278-299 | No show-password toggle | Add toggle aria-pressed |
| AUTH-04 | Sign-in & app shell | Low | UX | set-password.tsx:301,239-266 | Save disabled unexplained while session check runs | Loading state until checked |
| AUTH-05 | Sign-in & app shell | Low | Nav | set-password.tsx:260-265 | "Back to sign in" plain <a> full reload, 12px, <44px | Router Link, 44px |
| AUTH-10 | Sign-in & app shell | Low | Nav | mfa.tsx:263-278 | Already-satisfied MFA shows "Go to home" not redirect | Auto-redirect |
| AUTH-14 | Sign-in & app shell | Low | Resp | AppShell.tsx:350,396 | Full nav only ≥1400px; 1366 laptops get hamburger | Collapse secondary items first |
| AUTH-15 | Sign-in & app shell | Low | Components | AppShell.tsx:356,503,458,572; NotificationBell.tsx:112; ThemeToggle.tsx:39 | Icon buttons hand-styled differently | Shared icon Button variant |
| AUTH-16 | Sign-in & app shell | Low | UX | AppShell.tsx:249-256,499-506 | WAS WRONG (said attendance): sign-out clears only pending leave withdrawals still in the 5-second undo window or in flight. Fixed in PR #4 [re-checked 2026-12-09] | Warn on manual sign-out; idle sign-out keeps them (done, PR #4) |
| AUTH-19 | Sign-in & app shell | Low | Polish | AppShell.tsx:487 | text-right and text-left on same element | Remove one |
| AUTH-23 | Sign-in & app shell | Low | Copy | NotificationBell.tsx:15-23 | "40d ago" never becomes a date | Date after 7d |
| AUTH-24 | Sign-in & app shell | Low | A11y | NotificationBell.tsx:98-127 | aria-live announces count every 60s poll; double toggle handler | Announce on increase only |
| AUTH-25 | Sign-in & app shell | Low | Nav,UX | CommandPalette.tsx:131-143,172-175 | PARTLY RIGHT: recent actions AND people entries store no path, so clicking them from Recent does nothing; leave search always opens /requests, not the item [re-checked 2026-12-09] | Store action id / hide |
| AUTH-26 | Sign-in & app shell | Low | Copy | CommandPalette.tsx:272-274,159,226 | Raw route paths shown; text-amber-500 | Section names; tokens |
| AUTH-27 | Sign-in & app shell | Low | Copy | AppShell.tsx:221-230,455-467 | Shows ⌘K to Windows users | Ctrl K on non-Mac |
| AUTH-28 | Sign-in & app shell | Low | Nav,Comp | __root.tsx:36-48,92-97; ErrorBoundary.tsx:187-199 | 404/error pages: hand-rolled buttons, "Go to Dashboard" vs "Home" | Button + one label |
| AUTH-33 | Sign-in & app shell | Low | UX | route.tsx:127 | Role-blocked deep link → generic toast | Persistent notice |
| AUTH-34 | Sign-in & app shell | Low | A11y | ui/input.tsx:15 vs styles.css:183 | Inputs ring-1 vs global 2px | One ring spec |
| AUTH-35 | Sign-in & app shell | Low | Colour | NotificationBell.tsx:118; HealthGate.tsx:85; route.tsx:163 | Hard-coded amber, bg-foreground badges | Warning tokens |
| DAY-06 | Home, attendance & leave | Low | Copy | DayDialog.tsx:59; CorrectionDialog.tsx; approvals WaitingSection.tsx:303 | Raw ISO dates | Format "Wed 9 Dec" |
| DAY-11 | Home, attendance & leave | Low | Polish | CockpitHome.tsx:566-572 | Banner heading duplicated in paragraph | Shorten |
| DAY-16 | Home, attendance & leave | Low | Copy | CockpitHome.tsx:413-468 | "Shift Clock active!", "Session concluded! Great job." tone | Neutral copy |
| DAY-18 | Home, attendance & leave | Low | Copy/Nav | home.tsx:17; mark.tsx:59; ScheduleRail.tsx:134 | Product name "Attendance Tracker" vs "CheckInDaily"; verbs check-in/start day/mark mixed | One name, one verb |
| DAY-19 | Home, attendance & leave | Low | Polish | home.tsx:42-46,73-86 | Team block pops in after 50ms timer (layout shift) | Skeleton |
| DAY-21 | Home, attendance & leave | Low | A11y/UX | features/approvals WaitingSection.tsx:123,136,189 | MOSTLY WRONG: Button size sm is 44px under md (max-md:h-11 wins), so phone targets are fine; 28px only on desktop. 'Approve All' colour is a design choice [re-checked 2026-12-09] | 44px touch; Approve All secondary |
| DAY-27 | Home, attendance & leave | Low | UX | approvals.tsx:206-212; useApprovalsData.ts:269 | Own request blocked silently | "Your own request" label |
| DAY-29 | Home, attendance & leave | Low | Copy | requests.tsx:386-396,531-541 | Chip + bold status duplicate; raw "withdrawn" | Chip + stage text |
| DAY-31 | Home, attendance & leave | Low | UX | requests.tsx:249-311 | Withdraw without confirm, 5s undo toast | Name dates in toast |
| DAY-35 | Home, attendance & leave | Low | A11y/Resp | features/work-hours EmployeeTable.tsx:336-353 | Inline shift editor h-6 inputs, 11px | ≥32px desktop |
| DAY-36 | Home, attendance & leave | Low | A11y | AttentionStrip.tsx:37-42 | Count badge read out of context | aria-label |
| EMP-09 | Employee lifecycle | Low | A11y | BulkUploadFlow.tsx:277-298 | PARTLY RIGHT: errors ARE shown in red under each cell (not only a tooltip); inputs have no labels and headers aren't linked [re-checked 2026-12-09] | aria-label/invalid/describedby |
| EMP-22 | Employee lifecycle | Low | Copy | BulkUploadFlow.tsx:55; employees_.bulk-upload.tsx:153-164 | "1 accounts"; unclear invite sent | Plurals; say what was sent |
| EMP-23 | Employee lifecycle | Low | Polish | OffboardingPipeline.tsx:166-171; DocumentTable.tsx:57-58; EmployeeProfileDialog.tsx:212 | Raw ISO dates | Formatter |
| EMP-24 | Employee lifecycle | Low | Copy | EmployeeProfileDialog.tsx:158; EmployeesTable.tsx:462; employees.tsx:269 | archived vs offboarded; Employees vs People & Teams | One term |
| EMP-25 | Employee lifecycle | Low | Copy | useOffboarding.ts; BulkUploadFlow.tsx:94,111,150 | Raw e.message toasts | toUserMessage |
| EMP-26 | Employee lifecycle | Low | Type | Settlement/Impact/Clearance dialogs; EmployeeProfileDialog.tsx:165 | 11px text, h-6/h-7 buttons in money dialogs | Larger base |
| EMP-27 | Employee lifecycle | Low | Resp | EmployeesTable.tsx:197 | ROW_HEIGHT 48 vs ~60px mobile rows | Measure |
| EMP-28 | Employee lifecycle | Low | States,Nav | onboarding-checklist.tsx:50-68,150 | Settings tab pops in; tab not in URL | Wait for me; URL tab |
| GAP-09 | Approval steps, reports, work hours, holidays, policies | Low | A11y | chains.tsx:379-421 | Labels w/o htmlFor; native selects; stage order gaps (assumption) | Fix |
| GAP-10 | Approval steps, reports, work hours, holidays, policies | Low | UX | chains.tsx:127-136,362-369 | Remove lacks impact preview | Reuse preview |
| GAP-13 | Approval steps, reports, work hours, holidays, policies | Low | Copy | holidays.tsx:348-394 | Raw ISO + US weekday; "Add holiday" hint to employees | formatDateIst; HR-only hint |
| GAP-14 | Approval steps, reports, work hours, holidays, policies | Low | UX | holidays.tsx:277 | Only 3 years selectable | Widen |
| GAP-15 | Approval steps, reports, work hours, holidays, policies | Low | Resp | holidays.tsx:246-320; report.tsx:225-291 | Crowded header action rows | Menu on mobile |
| GAP-17 | Approval steps, reports, work hours, holidays, policies | Low | Copy | report.tsx:299-305; HrWorkHoursDashboard.tsx:256 | "Organization-Wide Attendance Matrix", "Asia/Kolkata" | Plain |
| GAP-20 | Approval steps, reports, work hours, holidays, policies | Low | UX | LeaveBalancesPanel.tsx:105-107,285-313 | Required reason unmarked; negative balance no warning | Marker; warning |
| GAP-21 | Approval steps, reports, work hours, holidays, policies | Low | Copy | ExitPolicyPanel.tsx:149-181,402 | "Divisor", "Alumni Vault" jargon | Plain examples |
| GAP-23 | Approval steps, reports, work hours, holidays, policies | Low | States | HrWorkHoursDashboard.tsx:446-450; EmployeeTable.tsx:274-283 | Two empty messages | Keep one |
| GAP-24 | Approval steps, reports, work hours, holidays, policies | Low | A11y | CodeLegend.tsx:16-20; report.tsx:343-356 | Non-interactive tab stop; two legends | Drop tabIndex; one legend |
| GAP-25 | Approval steps, reports, work hours, holidays, policies | Low | Copy,Nav | StagePanel.tsx:20-22,66-67 | "No approval chain configured." dead end | "No approver set yet" + link |
| PAY-05 | Payroll & money | Low | UX | PublishDialog.tsx:77-90 | Typed PUBLISH: no reset/Enter handling verified | Reset on close |
| PAY-07 | Payroll & money | Low | A11y | PayslipTable.tsx:204-243 | th without scope, no caption | scope=col, sr-only caption |
| PAY-10b | Payroll & money | Low | Copy | features/payroll/components/RunToolbar.tsx:100-104 vs payroll-runs.tsx:~721 | Publish date shown two ways ("Published on" slice vs formatIst) | One helper |
| PAY-11 | Payroll & money | Low | Nav | payroll-runs.tsx; RunToolbar | No forward link run → reconciliation | Add link |
| PAY-12 | Payroll & money | Low | Layout | payroll-runs.tsx:~270-277; RunToolbar.tsx:60-68 | Decorative banner, duplicate headings | Remove |
| PAY-16 | Payroll & money | Low | Consistency | ClaimsTable.tsx:176,191 | Dates/amount formats differ mobile vs desktop | Unify |
| PAY-17 | Payroll & money | Low | Colour | ClaimsTable.tsx:21-29 | amber-800 on amber/10 to compute | Compute |
| PAY-18 | Payroll & money | Low | Comp | ClaimsTable.tsx:236-265 | Withdraw confirm not destructive variant | Destructive |
| PAY-19 | Payroll & money | Low | Resp | my-payslips.tsx:~236-245,148 | WAS WRONG (main claim): phone payslip cards DO show gross, deductions and net. True: marketing copy ('Employee Financial Vault', '1-Click PDF Download') [re-checked 2026-12-09] | Plain copy |
| PAY-21 | Payroll & money | Low | Polish | my-payslips.tsx:~72,148 | "₹0" fallback vs no-₹ values | Same helper |
| PAY-23 | Payroll & money | Low | Type | DeclarationForm.tsx:456-470 | Placeholder lakh-format, value ungrouped, no validation | Format on blur |
| PAY-25 | Payroll & money | Low | Copy | DeclarationForm.tsx:451; tax-declaration.tsx | "Section 115BAC" in employee copy; native select for HR picker | Tooltip; combobox |
| PAY-27 | Payroll & money | Low | Copy | features/salary-rules RuleFields.tsx:93-555 | Mixed casing, "Pay Divisor Strategy" jargon | Sentence case + help |
| PAY-30 | Payroll & money | Low | Nav | hr-reports.tsx:~25 | Description promises more than matrix (assumption) | Align |
| PAY-31 | Payroll & money | Low | Polish | features/balances-import/PreviewTable.tsx:20-75 | Header not sticky | Sticky |
| PAY-32 | Payroll & money | Low | States | features/pilot-reconciliation/ReconciliationResults.tsx:59 | "-" for null confusable with minus | "—" + sr-only |
| PAY-33 | Payroll & money | Low | Quality | tests/a11y/accessibility.spec.ts; mobile-core.spec.ts | a11y tests miss tax-declaration, reimbursements, balances-import, pilot-reconciliation | Add routes |
