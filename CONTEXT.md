# Attendance & Payroll

The core operational domain for tracking daily employee attendance, managing leave requests, and executing monthly payroll runs with statutory compliance.

## Language

### Attendance & Leave

**Attendance Entry**:
A daily record of an employee's presence, absence, or special working arrangement for a single calendar date.
_Avoid_: Check-in log, timesheet

**Short Code**:
A compact identifier representing an approved attendance status (e.g., P for Present, CL for Casual Leave, WO for Week Off).
_Avoid_: Attendance status string, punch type

**Loss of Pay**:
Any period or unapproved absence that directly reduces an employee's payable days for a payroll run.
_Avoid_: Unpaid leave, penalty days

**Payable Days**:
The count of approved days in a payroll period for which an employee is entitled to receive wages, evaluated as scoped calendar days minus Loss of Pay (unmarked days, casual leave exceeding available balance, and late arrival penalties).
_Avoid_: Paid days, billable days

**Company Holiday**:
A centrally designated non-working day granted org-wide that automatically counts as a paid holiday without requiring individual attendance marking.
_Avoid_: Public holiday, official leave, bank holiday

**Optional Holiday**:
A designated floating holiday from a central roster that an employee can choose to observe, subject to quota and approval; a claim draws only on the attendance code HR has designated for optional holidays, and cannot be made until one is designated.
_Avoid_: Restricted holiday, elective holiday

**Approval Sweep**:
The daily scheduled background job that inspects pending leave requests and advances or auto-approves those exceeding their stage timeout; a request stuck at its final stage, or waiting on an approver who has left, is escalated to HR Admin instead of being auto-approved.
_Avoid_: Timeout cron, escalation job, auto-tick

**Operational Timezone**:
The standardized corporate timezone (Asia/Kolkata) that dictates calendar day boundaries, cutoffs, and scheduled sweeps across client and server.
_Avoid_: Local time, server time, system clock

**Leave Accrual**:
The incremental monthly addition of earned casual leave entitlement into an employee's cumulative balance across the calendar year.
_Avoid_: Leave credit, monthly allotment

**Leave Rule**:
The admin-configured entitlement policy defining monthly allowance, annual quota, year-end carry-forward cap, and balance check enforcement per attendance status code, supporting org default and team-level overrides.
_Avoid_: Leave type setting, quota config

**Comp-Off Credit**:
An earned leave entitlement accrued specifically by recording an approved working attendance entry on a scheduled Company Holiday or Week Off, consumable as compensatory time off.
_Avoid_: Free day, extra leave, overtime token

**Policy Threshold**:
An admin-configured monthly advisory frequency limit on non-leave status codes (e.g. Work From Home or On Duty) that alerts approvers of policy deviations during the approval workflow.
_Avoid_: Soft cap, warning limit, WFH quota

**Leave Rollover**:
The year-end transition on December 31 that carries forward unused leave balances into the new calendar year up to an admin-configured cap, lapsing any surplus.
_Avoid_: Year-end reset, carryover sweep, leave lapse

**Same-Day Attendance Window**:
The operational restriction limiting employee self-attendance logging strictly to the current calendar date in Asia/Kolkata.
_Avoid_: Backdated entry, retrospective check-in

**Work Session**:
A contiguous attendance interval opened by a check-in and closed by a check-out, with its own breaks and derived gross, break and net minutes; an employee has at most one per day (split shifts are not supported).
_Avoid_: Time log, timesheet row, punch aggregate

**Week-Off Pattern**:
The recurring weekly non-working schedule (such as 5-day week, 6-day week, alternate Saturdays, or custom days) configured in salary rules at the organization level with optional team-level overrides.
_Avoid_: Weekend rule, shift roster

**Implicit Week-Off Credit**:
The automated evaluation during payroll calculation that treats any unmarked date falling on a scheduled week-off as an approved payable day, preventing false Loss of Pay penalties without requiring manual weekend check-ins or database table bloat.
_Avoid_: Weekend auto-punch, auto-credit cron

**Manager Attendance Override**:
The privileged workflow enabling Managers and HR Admins to adjust or record attendance for past dates until the covering payroll run is finalised; an override made while that run is still a draft marks the draft as needing recalculation.
_Avoid_: Late entry approval, manual punch

**Unconfirmed Day**:
A day whose Work Session was closed automatically because the employee forgot to check out; it is neither paid nor docked until the manager confirms how it counts, which must happen before payroll is finalised.
_Avoid_: Auto-checkout day, incomplete day, missing punch penalty

**Half-Day Leave**:
Leave covering one half of a working day; it costs 0.5 day of leave balance and counts as 0.5 day in payroll.
_Avoid_: Partial leave, short leave

**Leave Collision**:
A check-in on a date already covered by approved leave; the employee must confirm, after which the leave for that date is cancelled and its balance restored. Leave can never cover dates before the employee's join date.
_Avoid_: Working on leave, double-booked day

**Unmarked Loss of Pay**:
The automated conversion of any past un-marked working day lacking an approved leave record into a payable day deduction during payroll run generation.
_Avoid_: Absent deduction, unexcused absence penalty

**Attention Strip**:
The HR and Admin home-screen summary of items needing action: payroll runs awaiting a step, settlements near or past their Final Dues Deadline, escalated approvals and Unconfirmed Days, and joiners with missing master data.
_Avoid_: HR dashboard, alerts panel, to-do widget

**Payroll Treatment**:
The wage classification assigned to an attendance status code (e.g. paid working, paid non-working, unpaid loss of pay, or leave deduction) that dictates how the calculation engine evaluates payable days and deductions without developer intervention.
_Avoid_: Code type, pay flag, attendance category

**Sparse Rule Inheritance**:
The configuration pattern where team-level salary rule overrides store nullable fields, dynamically falling back to the active organization-level default for any unspecified parameter rather than cloning full rows at creation time.
_Avoid_: Partial override, setting copy, cascade rule

**Holiday Payroll Guardrail**:
The validation lock preventing deletion or modification of company holidays falling within calendar periods covered by finalized or actively computed payroll runs. Adding a holiday on a date with already-approved leave never changes balances by itself; HR is shown the affected leave and resolves each one.
_Avoid_: Holiday lock, calendar freeze

**Auto-Scaffolded Approval Chain**:
A baseline single-stage approval route automatically generated by the system when a new attendance code requiring approval is defined, preventing unroutable leave requests.
_Avoid_: Default route generator, fallback chain

**Incomplete Punch**:
An attendance status assigned to an unclosed work session that was automatically terminated by the system at shift cutoff, requiring managerial regularization approval before it can be credited as a payable day.
_Avoid_: Hanging punch, auto-logout mark, missing checkout

**Shift-Start Date Anchoring**:
The operational rule attributing a continuous work session that crosses the midnight boundary to the calendar date on which the shift commenced.
_Avoid_: Midnight rollover, split punch, next-day attendance

**Balance Shortfall Loss of Pay Conversion**:
The discretionary approver action permitting approval of a leave application that exceeds available quota by converting the unbacked days into Loss of Pay.
_Avoid_: Deficit leave, negative balance allowance, unearned leave credit

**Majority Hours Shift Rule**:
The scheduling policy attributing a cross-midnight work session to whichever calendar date contains the majority (>50%) of worked hours for the purpose of week-off, holiday, and comp-off evaluation.
_Avoid_: Dominant shift date, midnight tipping point

**Leave Shortfall Splitting**:
The automated division of an overdrawn leave request into distinct attendance records: funded days assigned to the requested leave code, and unbacked days assigned to Leave Without Pay (`LWP`).
_Avoid_: Fragmented leave, partial leave split

**Attendance Slot**:
The granular interval unit (`full_day`, `first_half`, or `second_half`) assigned to an attendance entry, permitting distinct working punches and approved leave records to coexist on the same calendar date.
_Avoid_: Split day, punch division, half mark

**Sandwich Rule**:
A configurable leave policy parameter that treats scheduled week-offs and company holidays falling contiguously between approved leave dates as deducted leave days rather than paid rest days.
_Avoid_: Weekend penalty, intervening holiday deduction, contiguous leave trap

**Rolling Comp-Off Token**:
A compensatory leave entitlement that expires after a fixed rolling duration (90 days) from the date earned, exempt from year-end rollover carry-forward and ineligible for final separation encashment.
_Avoid_: Expiring comp-off, floating day, comp credit rollover

### Employee Lifecycle

**Join Date**:
The first calendar date on which an employee is on company payroll and eligible to log attendance.
_Avoid_: Start date, onboarding date

**Exit Date**:
The final working calendar date on which an employee is in service, after which they are ineligible to log attendance or accrue payable days.
_Avoid_: Relieving date, termination date, last working day

**Last Working Day (LWD)**:
The final designated calendar date on which a departing employee performs work duties, after which attendance check-in access is permanently frozen and departmental clearance begins.
_Avoid_: Resignation day, cutoff date

**Offboarding Lifecycle State**:
The discrete progression stage (`active`, `notice_period`, `clearance_pending`, `settlement_drafted`, `settled_and_archived`) governing an employee from initial resignation through physical clearance, financial settlement, and account deactivation.
_Avoid_: Separation status, exit flag

**Full & Final (F&F) Settlement**:
The dedicated, off-cycle financial calculation and disbursement process that reconciles a departing employee's prorated monthly salary, unavailed leave encashment, statutory gratuity, notice period shortfall, and asset deductions independently of the company-wide monthly payroll run.
_Avoid_: Exit pay, final salary batch, clearance payout

**Final Dues Deadline**:
The date by which a Full & Final Settlement must be paid: the Exit Date plus two working days. A settlement unpaid after this date is overdue and flagged to HR; nothing is blocked.
_Avoid_: F&F SLA, settlement target date

**Encashable Leave Type**:
A leave type marked as payable in cash at exit; only balances of encashable types (typically earned or privilege leave) enter the Full & Final Settlement.
_Avoid_: Paid-out leave, convertible leave

**Death or Disability Exit**:
An exit reason under which statutory gratuity is payable regardless of length of service, paid to the recorded nominee or legal heir rather than the employee.
_Avoid_: Tenure waiver, special exit

**Relieving Letter**:
A neutral letter stating only the employee's joining and relieving dates; it declares "no outstanding liabilities" only when the settlement shows nothing owed and no clearance was waived.
_Avoid_: Experience certificate, release letter

**Resignation Withdrawal**:
The cancellation of a pending exit before its Full & Final Settlement is finalised, returning the employee to active service with no settlement produced.
_Avoid_: Exit reversal, undo offboarding

**Rehire**:
The return of a former employee on their original employee record, keeping all prior history, restoring sign-in, and starting a new period of service.
_Avoid_: Re-onboarding, duplicate employee, reactivation

**Notice Buyout**:
An approved early exit in which the shortfall in the Contractual Notice Period is recovered from the employee in the Full & Final Settlement.
_Avoid_: Notice waiver, short notice, notice pay

**Departmental Clearance Checkpoint**:
An itemized sign-off item (e.g. IT Hardware, Company Finance, Admin/Security Badge, KT) required from organizational teams before final settlement funds are locked and disbursed.
_Avoid_: No dues check, asset return flag

**Alumni Vault**:
The restricted 90-day read-only portal view granting departed employees secure access to download past payslips, F&F settlement sheets, and relieving certificates while prohibiting any operational access or directory browsing.
_Avoid_: Ex-employee view, archive portal

**Secure Document Link**:
A one-time download link HR issues on request so a former employee can retrieve their own records after the Alumni Vault window has closed.
_Avoid_: Emailed payslip, shared file, alumni extension

**Bank Detail Change**:
A change to an employee's salary bank account, which requires salary permission and takes effect only after a second authorised person approves it.
_Avoid_: Profile edit, account update

**Statutory Retention Period**:
How long wage, attendance and payroll records must be kept under applicable Indian law; after it ends for a former employee, their personal data is anonymised rather than kept.
_Avoid_: Data purge, archive window

**Data Request**:
A logged request from an employee or former employee to see, correct or erase their personal data, as required by the DPDP Act 2023.
_Avoid_: Privacy ticket, GDPR request

**Complete Backup**:
A nightly automated copy of the database, stored files (payslips, documents) and sign-in accounts, sufficient on its own to restore the system; proven by a test restore each quarter.
_Avoid_: DB dump, snapshot, export

**Two-Step Sign-In**:
Sign-in requiring a password plus a code from an authenticator app; mandatory for HR and Admin roles, optional for others.
_Avoid_: 2FA, OTP login, MFA

**Scheduled Job**:
A recurring background task (accrual, rollover, approval sweep, expiries, retention and similar) started only by the database's own timer; a manual "run now" exists for recovery but is never a second schedule.
_Avoid_: Cron, workflow, background task

**Overdue Job**:
A Scheduled Job that has not completed successfully within its own expected interval; every Scheduled Job is watched, and a rejected or misconfigured run counts as a failure, not as "never ran".
_Avoid_: Stale cron, missed heartbeat

**Reimbursement Claim**:
An employee's request to be repaid a business expense, backed by a receipt and optionally a bill number and vendor GSTIN; claims above a set amount need one extra approval, and once approved it is paid through the next payroll run.
_Avoid_: Expense, bill, refund

**Claim Category**:
A type of reimbursable expense carrying its own per-claim cap (claims above it are refused) and a taxable flag deciding whether approved amounts are tax-free or treated as taxable pay.
_Avoid_: Expense head, claim type

**Possible Duplicate Claim**:
A claim matching an earlier claim by the same employee on amount, date and category, or on bill number; it is flagged to the approver but not blocked.
_Avoid_: Double claim, repeat bill

**Recovery Demand Notice**:
A formal demand document generated when total separation recoveries and notice shortfalls exceed an employee's total earnings, detailing the net deficit payable back to the company by the departing employee.
_Avoid_: Negative payslip, bill, debt notice

**Synthesized Separation Payslip**:
An immutable payslip record generated during Full & Final Settlement finalization that encapsulates exit-month earnings and statutory deductions, preventing duplicate inclusion in standard monthly payroll runs while ensuring compliance reporting integrity.
_Avoid_: Exit slip, dummy payslip, F&F receipt

**Off-Cycle Separation Disbursement**:
An independent settlement payment voucher issued immediately upon Full & Final finalization, isolated from the monthly payroll bank transfer export to prevent duplicate payments.
_Avoid_: Out-of-band wire, ad-hoc payout, clearance check

**Contractual Notice Period**:
The individual or status-derived duration of notice (distinguishing probationary from confirmed service) an employee must serve upon resignation before exit clearance.
_Avoid_: Serving days, resignation window, exit timeline

**Offboarding**:
The administrative workflow of recording an employee's exit date, deactivating authentication access, and resolving outstanding leave requests.
_Avoid_: Separation, de-provisioning, firing

**Cutover**:
The designated first calendar date of a month from which daily attendance tracking and monthly payroll runs become active in the system, leaving prior history archived externally.
_Avoid_: Go-live date, migration day

**Break-Glass**:
An emergency out-of-band administrative procedure using server credentials to restore HR/Admin privileges when all active administrative accounts are locked out.
_Avoid_: Backdoor, master key, emergency login

**Broadcast Announcement**:
An in-app notice published by HR and delivered to all or targeted employees through the application notification system without external email dependencies.
_Avoid_: Mass email, memo, company blast

**Invitation Template**:
The admin-customizable email invitation message and instructional text dispatched to newly onboarded employees to guide initial login and password creation.
_Avoid_: Welcome email draft, invite layout

**Announcement Template**:
A persistent, reusable message preset (subject and body) maintained by HR for recurring company-wide or departmental notices (such as payroll cutoffs or holiday closures).
_Avoid_: Canned message, notice preset

**Channel Notification**:
An automated external message dispatched via Zoho Cliq webhook to alert managers of pending approvals or notify HR when payroll batches are ready.
_Avoid_: Chat alert, external ping, bot blast

**Privileged Session**:
An authenticated user session holding the HR/Admin role, subject to strict security constraints including automatic termination after 30 minutes of user inactivity.
_Avoid_: Admin login, manager session, elevated token

### Payroll & Compliance

**Payroll Run**:
A point-in-time calculation batch for an entire organization or team over a calendar period, transitioning from draft to finalized to published.
_Avoid_: Salary cycle, payroll batch, pay run

**Payslip**:
An immutable record of attendance, earnings, statutory deductions, and net pay for an individual employee within a payroll run.
_Avoid_: Salary slip, pay stub

**Company Profile**:
The canonical organization identity record defining legal entity name, trade name, registered office address, statutory identification numbers (CIN, GSTIN, PAN), and authorized signatory credentials.
_Avoid_: Org settings, company config, company info

**Typographic Letterhead**:
The standardized corporate header rendered at the top of generated payslip PDFs displaying company identity, corporate registrations, and operational period without third-party binary image dependencies.
_Avoid_: PDF logo block, letterhead banner

**Payslip Disclaimer**:
An admin-configurable legal or operational notice (e.g. computer-generated document certification) rendered at the footer of published payslips.
_Avoid_: Fine print, payslip note

**Custom Deduction Label**:
An organization-defined descriptive title replacing the generic "Other deductions" line item on employee payslips and payroll registers to reflect org-specific deductions (e.g. Salary Advance Recovery, Transport Deduction).
_Avoid_: Misc label, deduction text

**Payroll Register**:
The comprehensive monthly export detailing attendance totals, gross earnings, itemized statutory deductions, and net disbursement for all employees in a payroll run.
_Avoid_: Payroll dump, salary sheet, wage report

**Payroll Adjustment**:
A corrective credit or deduction applied within a subsequent payroll run to rectify attendance or earnings discrepancies from a previously published immutable run.
_Avoid_: Retroactive edit, salary fix, retraction

**Payment Batch**:
The recorded hand-off of one payroll run's net pay to the bank; at most one live batch exists per run, and a run cannot produce a batch while any included employee lacks bank details.
_Avoid_: Bank file, salary sheet download, payout export

**Owner Override**:
The audited exception that lets a designated owner publish a payroll run they also prepared, used only when no second approver exists. Normally the second approver is an Admin, who can open payroll and settlement screens only to confirm or publish, never to edit.
_Avoid_: Self-approval, admin bypass, single sign-off

**Statutory Deductions**:
Legally mandated employee withholdings comprising Provident Fund (PF), Employee State Insurance (ESI), Professional Tax (PT), and Tax Deducted at Source (TDS).
_Avoid_: Government taxes, mandatory cuts

**Statutory Parameterization**:
The organization-level configuration of statutory deduction rates (Provident Fund percentage and wage ceiling, Employee State Insurance percentage and gross threshold) stored within `salary_rules` that enables self-service regulatory rate adjustments without code changes.
_Avoid_: Tax hardcoding, government rate table

**Basic Wage**:
The portion of base salary used as the calculation foundation for statutory deductions such as Provident Fund.
_Avoid_: Minimum wage, core salary

**Provident Fund**:
The mandatory social security retirement deduction calculated as a percentage of Basic Wage, subject to statutory wage ceilings.
_Avoid_: EPF, pension fund

**Employee State Insurance**:
The statutory healthcare benefit deduction applied to employees whose contractual monthly wage falls within the statutory wage threshold at the start of an ESI Contribution Period.
_Avoid_: Medical insurance deduction

**ESI Contribution Period**:
A fixed half-year (April–September or October–March) during which an employee's ESI coverage, once decided from their contractual monthly wage, does not change even if earnings in a month dip or rise.
_Avoid_: ESI month, ESI eligibility check

**Professional Tax**:
A state-level employment tax levied as a flat or slab-based monthly deduction, governed by the state of the employee's work location and returned separately per state.
_Avoid_: State tax, occupation tax

**Tax Deducted at Source**:
Income tax withheld on estimated annual personal income as determined by employee tax declarations or HR assessment.
_Avoid_: Income tax withholding, PAYE

**Domestic Currency Standard**:
The intentionally fixed operational currency (Indian Rupee, INR, ₹) and locale formatting (en-IN) anchored to Indian labor compliance, ensuring statutory wage ceilings and deduction slabs remain mathematically consistent without currency conversion volatility.
_Avoid_: Multi-currency switch, floating locale

**Overtime Allowance**:
A statutory earnings component calculated from manager-approved working hours exceeding daily or weekly policy thresholds, added to gross remuneration at the designated overtime multiplier. Hours clocked beyond the threshold but not approved are never paid.
_Avoid_: Extra hours pay, OT bonus, comp cash

**Statutory Working Paper**:
An app-generated summary of PF, ESI, PT or TDS figures that the company's CA or the government portal uses to prepare the actual filing; it is never itself the filing and never contains placeholder identifiers.
_Avoid_: Official return, upload file, challan

**Split-Period Proration**:
The payroll calculation mechanism that evaluates attendance and daily rates across multiple distinct compensation intervals when an employee's base salary changes mid-period.
_Avoid_: Salary hike adjustment, mid-month blend, dual-rate slip

**Salary Revision**:
A dated change to an employee's base salary with a recorded reason; a revision effective in an already-paid month produces arrears as a One-Time Earning in the next run.
_Avoid_: Salary edit, hike, increment overwrite

**Resolve on Behalf**:
HR's audited decision on an escalated leave request in place of the stuck approver, requiring a written reason.
_Avoid_: Force approve, override approval

**Parameter-Driven Professional Tax**:
Statutory professional tax calculation supporting localized month-specific surcharges (such as Maharashtra February rate adjustments) and demographic exemptions parameterized directly within salary rules.
_Avoid_: Hardcoded state tax, manual PT override, slab tweak

**Two-Tier Tax Investment Verification**:
The dual-phase tax declaration process transitioning from provisional employee self-declarations (April–December) to HR-audited documentary proof amounts (January–March) for statutory Section 192 TDS withholdings.
_Avoid_: Ad-hoc proof review, single-number tax form, provisional tax trap

**Tax Regime Lock**:
The point (the annual proof cutoff, 15 February) after which an employee can no longer switch between the old and new tax regimes or edit declarations for that financial year.
_Avoid_: Regime freeze, declaration close

**Previous Employer Income**:
Salary and TDS a mid-year joiner received from earlier employers in the same financial year (Form 12B), counted in year-to-date figures when projecting annual tax.
_Avoid_: Prior salary, carried income

**One-Time Earning**:
A non-recurring taxable earnings line (bonus, arrears, incentive, or the credit side of a Payroll Adjustment) added to a single payroll run and included in TDS projection.
_Avoid_: Ad-hoc pay, extra credit, manual addition

## Design System & UX Conventions

### Anti-Sprawl Layout & Decorative Restraint

A dense, utilitarian visual design rule forbidding multi-card dashboards, decorative gradients, floating drop shadows, and oversized margins:

- **Hairline Boundaries**: All key metrics, panels, and collections must render in compact tabular containers (`Panel`, `StatRow`, data tables) bounded exclusively by single-pixel hairlines (`border border-border bg-card`).
- **Drop Shadow Purge**: In-page cards, tables, panels, and action strips must have zero drop shadows (`shadow-none`). Elevated floating overlays (modals, dialogs, popovers, dropdown menus) are restricted to at most a subtle `shadow-xs` / `shadow-sm` purely for visual layer separation; heavy default shadows (`shadow-md`, `shadow-lg`, `shadow-xl`) are prohibited.
- **Corner Radius Normalization**: Corner radiuses are clamped uniformly across the entire application to `rounded-md` (0.25rem / 4px default, maximum 0.375rem / 6px). Larger radiuses (`rounded-lg`, `rounded-xl`, `rounded-2xl`) and pill-shaped containers are strictly forbidden.
- **Zero Decorative Gradients**: Gradients on backgrounds, buttons, text, and decorative borders are prohibited org-wide. Visual confidence is communicated through sharp contrast, typography, and clean information hierarchy.

### Typographic Scale

A strict 4-step hierarchy for all operational workflows:

- **Caption**: 11px (`text-[11px]`) for hints, timestamps, metadata labels, and statutory subtitles.
- **Body**: 12px (`text-xs`) for table cells, descriptions, form input values, and interactive items.
- **Subheading**: 14px (`text-sm font-medium`) for section headers, panel titles, and modal headers.
- **Title**: 16px (`text-base font-semibold tracking-tight`) for page titles and high-level summaries.

### Core Primitives

The standardized reusable interface building blocks:

- **Button**: Compact action trigger (`size="sm"` by default in tables/action bars, `size="default"` for primary single-action forms).
- **Form Controls & Inputs**: Two-tier density standard:
  - _Table & Filter Tier_: `h-8 text-xs px-2 tabular-nums rounded-[3px] border` strictly for inline table cells, table filters, search bars, and date/scope switchers.
  - _Form & Modal Tier_: `h-9 text-sm px-3 rounded-md border` strictly for standalone modal inputs, dialog forms, and primary record edits.
- **StatusChip**: Normalized semantic indicator for lifecycle and workflow states. Generic shadcn pill `Badge` components and ad-hoc inline badge spans are prohibited.
- **Panel**: Compact single-pixel bordered container with standardized header and content padding (`p-3.5`). All ad-hoc section/card containers must use `Panel`.
- **StatRow & Stat**: Standardized metric summary display for key indicators across both home cockpits and operational screens (`Mark Attendance`, `Payroll Runs`). Ad-hoc grid cards for summary metrics are prohibited.
- **DataTable**: Dense, horizontally scrollable tabular display with sticky headers and tabular numerals (`tabular-nums`).

### Unified Status Language

All operational status representations across the application must use a unified visual schema:

- **Geometry**: Boxed compact radius (`rounded`, 0.25rem), padding `px-1.5 py-0.5`, typography `text-[11px] font-medium leading-none`. Rounded pill shapes are prohibited.
- **Column Semantic Parity**: Status columns in tables must maintain uniform visual weight. Unchipped raw text alternating beside status chips (e.g. "Direct check-in" next to "Approval required") is prohibited; all states in a status column must render as a `StatusChip` (using `neutral` for baseline/default states).
- **Semantic Intents**:
  - `neutral`: Muted outline (`bg-muted/50 border-border text-muted-foreground`) for Active account, Withdrawn leave, Optional holiday, Direct check-in, Skipped stage (`Skipped`), Auto-approval timers (`Auto-approves in Xd`).
  - `pending` / `warning`: Amber outline (`bg-amber-500/10 border-amber-500/30 text-amber-700 dark:text-amber-400`) for Pending First Login, Draft Payroll, Applied / Approval Waiting, Missing Salary blocker (`Missing salary`), Pending Leave blocker (`Pending leave`), Approval Required, Escalated stage (`Escalated to HR / Admin`).
  - `info`: Sky/Blue outline (`bg-sky-500/10 border-sky-500/30 text-sky-700 dark:text-sky-400`) for Finalized Payroll, In-Review, Skip-level override (`Skip-level override`).
  - `success`: Emerald outline (`bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-400`) for Approved Leave, Published Payroll, Mandatory Holiday, Present, Auto-approved stage (`Auto-approved`).
  - `danger`: Red outline (`bg-destructive/10 border-destructive/30 text-destructive`) for Rejected Leave, Offboarded Account, Loss of Pay, Skip-level rejection (`Skip-level rejected`), Overdue stage (`Overdue`).
- **Attendance Code Passthrough**: Dynamic attendance codes (`P`, `WFH`, `CL`, etc.) retain their distinct hue while matching the exact same geometry and border density.
- **Workflow & Stage Consistency**: Ad-hoc inline spans for workflow states and blocker tags are prohibited. Every lifecycle state, blocker, and stage escalation milestone must render via `StatusChip`.
- **Dual-Channel Status Encoding**: Status is never conveyed by color alone (WCAG 1.4.1). Every `StatusChip` pairs color with explicit text labels. Decisive terminal and urgent states (`Approved`, `Rejected`, `Overdue`, `Offboarded`) selectively pair a leading 12px semantic icon with their text label to enable instant dual-channel recognition for colorblind users without crowding routine status chips.
- **Explicit Missing Date Glyphs in Grids**: In monthly attendance grids, past working dates lacking recorded attendance must never render as blank empty voids. They must display an explicit, subdued neutral glyph (`·` or `—` in `text-muted-foreground/50`) so missing entries are clearly distinguishable from future dates or rendering glitches.

### Theme & Viewport Adaptation

- **Theme Strategy**: Dual-mode OKLCH token mapping with system default (`prefers-color-scheme`), persistable user toggle (System / Light / Dark), and zero-FOUC initialization.
- **Dark Mode Contrast & Restraint**:
  - _Destructive Contrast_: Dark mode `--destructive` is tuned to `oklch(0.52 0.22 25)` paired with pure white text (`oklch(1 0 0)`) to maintain authoritative emergency signaling while guaranteeing strict WCAG AA contrast ($>5:1$).
  - _Anti-Glare Grid Cells_: In Dark mode, attendance cells must never render full-bleed, saturated neon hex backgrounds. Instead, they use calibrated translucent fills (15–20% opacity of the code color, 35% border, crisp readable foreground ink) matching `StatusChip` conventions.
  - _Zero Ghost-Bleed Tables_: Sticky table headers and frozen primary columns (`Employee` name) must use 100% solid, opaque background tokens (`bg-card` or `bg-muted`) without alpha opacity, preventing scrolling records from bleeding through during viewport navigation.
  - _Standardized Alert Inks_: Warning and notice banners must use standardized semantic tokens (`border-amber-500/30 bg-amber-500/10 text-amber-900 dark:text-amber-300`) with no arbitrary variations.
- **Viewport Architecture**:
  - _Mobile-First Persona_ (Employee Home, Mark Attendance, My Requests, My Payslips): Constrained centered column (`max-w-xl sm:max-w-2xl`) with thumb-friendly touch targets.
  - _Desktop Admin Persona_ (Report, Payroll Runs, Employees & Teams, Holidays): Fluid widescreen (`max-w-[1600px]`) with horizontal scrolling tables and sticky primary keys.
  - _Navigation Breakdown & Tablet Drawer_: Desktop horizontal navigation is strictly reserved for `lg` (1024px) and wider. Viewports below `lg` (including 768px–1023px tablet screens) must collapse navigation into the fast slide-out drawer (`hidden lg:flex` for desktop links, `lg:hidden` for hamburger trigger), completely preventing multi-line header wrapping.
  - _Tablet Data Grid Degradation_:
    - In [Payroll Runs](file:///C:/Users/HP/OneDrive/Desktop/Projects/KIRO/checkindaily/daily-check-in/src/routes/_authenticated/payroll-runs.tsx), viewports below `lg` render the past batch history as a compact horizontally scrollable chip strip (`overflow-x-auto gap-2`) above the active run, ensuring the primary review table remains above the fold.
    - In [Report](file:///C:/Users/HP/OneDrive/Desktop/Projects/KIRO/checkindaily/daily-check-in/src/routes/_authenticated/report.tsx), dense 32px spreadsheet cells are preserved for visual overview, while tapping a frozen employee cell provides access to a full-month touch inspection drawer with ergonomic 44px targets.

### Purposeful Motion & Transition Restraint

- **Zero Decorative Overhead**: Page entrance fades, parallax effects, and floating card hover transforms are strictly forbidden. Layouts must render with instantaneous visual stability.
- **Snappy Utility Navigation**: Mobile navigation drawers and slide-outs are clamped to `150–200ms ease-out` (`duration-200`). Sluggish 300–500ms transitions are prohibited.
- **Operational Action Bridging**: When high-stakes actions complete (such as an approval inbox decision or recording attendance), the interface uses a crisp `150ms` functional micro-transition (row exit fade/height collapse or status banner crossfade) to confirm execution without abrupt layout snapping.
- **Calm Cursor Tracking**: Dense tabular displays use a subtle `100–150ms` background-color transition (`transition-colors`) on row hover to prevent distracting strobe-like flicker across large data grids.

### Accessibility & Keyboard Navigation Floor

- **Universal Interactive Ring**: Every interactive element (`button`, `input`, `select`, `textarea`, `a`, `[tabindex="0"]`) unconditionally displays a 2px high-contrast focus indicator (`outline: 2px solid var(--color-ring); outline-offset: 1px;`) when focused via keyboard (`:focus-visible`). Suppressing focus rings with `outline-none` without an explicit high-contrast replacement is strictly prohibited.
- **Inset Focus in Dense Tables**: Inside tight data table cells (attendance calendar buttons, salary triggers, deduction override inputs), focus indicators must use inset styling (`outline-offset: -1px` / `ring-inset`) to ensure the indicator is never clipped by `overflow-hidden` container edges or adjacent cell borders.

### Microcopy Conventions & Active Voice Symmetry

- **Display Alias**:
  An organization-configured user-facing label mapped to a system role or structural entity (e.g. "Supervisor" for Team Lead, "People Ops" for HR Admin, "Department" for Team) that customizes the UI vocabulary without altering underlying database enums.
  _Avoid_: Custom role, renamed enum, translation string

- **Purge of Implementation Jargon**:
  - _Approval Chain (not "Route")_: The canonical domain term is strictly **Approval Chain** or **Chain**. Terms like "route", "approval route", or "team route" are strictly forbidden in user-facing UI text.
  - _Step (not "Stage")_: Multi-level approval steps are presented in plain language as **Step X: {Role} review** (e.g. `Step 1: Team Lead review`). Internal labels like `Stage 1` and button labels like `View stages` are prohibited (use `View steps` / `Hide steps`).
  - _Items Requiring Attention (not "Blockers")_: Payroll calculation prerequisites must use plain operational language (`"{n} item(s) require attention before calculation"`). Developers' shorthand like "blocker" or "blockers" is prohibited.
  - _Plain Language Infrastructure_: Never expose internal technology or cron names (e.g. `pg_cron`) in administrative screens.
- **Strict Verb-Matched Feedback Symmetry**:
  - Every primary action trigger must exactly verb-match its success confirmation notification:
    - Button: `Create draft run` $\rightarrow$ Toast: `Draft run created`
    - Button: `Recalculate wages` $\rightarrow$ Toast: `Wages recalculated`
    - Button: `Finalize payroll run` $\rightarrow$ Toast: `Payroll run finalized`
    - Button: `Publish payslips` $\rightarrow$ Toast: `Payslips published`
    - Button: `Run Approval Check Now` $\rightarrow$ Toast: `Approval check completed`

### Employee Interaction Minimization

- **1-Tap Home Hero (Institutional Timekeeping Masthead)**: The Daily Operational Masthead on the Home screen serves as the single most visually confident moment in the application:
  - _Authoritative Date Presentation_: Today is displayed in human-first calendar format (e.g. `Wednesday, 16 September 2026`) in `text-base font-semibold text-foreground`, with the corporate operational timezone (`IST • Asia/Kolkata`) quietly badged.
  - _Urgent Clarity When Un-Marked_: When today is un-marked, the masthead surfaces immediate, prominent 1-tap instant action buttons (`Mark Present (Office)` as primary solid button, `Work From Home` as crisp outline) requiring exactly 1 tap with zero navigation or modals.
  - _Settled Trust When Marked_: When attendance is recorded, the masthead transitions to a solid, reassuring confirmation state featuring an explicit status seal, the exact attendance code chip (`Present`, `Work From Home`, `On Duty`), and an immutable timestamp.
  - _Visual Grounding_: Anchored by a single-pixel card border with a solid 4px Anchor Navy left edge (`border-l-4 border-l-primary bg-card p-4`), elevating the masthead above secondary audit panels.
- **Direct Leave Application**: My Requests and Employee Home must provide an immediate `Apply for Leave` trigger with pre-filled date and optional date range (Start/End Date) to prevent repetitive single-day submissions.
- **Past Un-Marked Lockout & Manager Override**: Past un-marked calendar dates lock for employee self-service and display an explicit "Unmarked (Contact Manager)" state. Managers and HR Admins hold exclusive override permissions up until draft payroll generation, preventing late-month backfill abuse while avoiding unfair pay loss for genuine edge cases.
- **Glanceable Request Status**: My Requests displays an inline workflow stage subtitle directly underneath the status chip (e.g., `Approved by Lead • Awaiting Manager`), eliminating accordion clicks. Audit history is housed in a compact detail modal, and an immediate `+ Apply for Leave` button is positioned in the page header.
- **Post-Generation Payslip Ledger**: My Payslips strictly displays finalized data only after a payroll run is generated/published. Granular daily rate formulas and intermediate draft calculations are hidden from employee view. The ledger displays a clean row per period (`Period`, `Payable Days`, `Gross Pay`, `Deductions`, `Net Pay`, `Download PDF`), keeping managerial compensation inputs (hikes, bonuses, deductions) scoped to HR/admin workflows.

### Approver & Management Workflows

- **Batch Routine Approval**: Approvers (Team Leads, Managers, HR Admins) can multi-select pending routine requests (e.g., standard WFH or single-day leaves) and approve them in a single atomic batch action.
- **Batch Approval Safety Guardrails**: Prior to executing batch approvals, a modal summary scans and flags:
  1. _Team Coverage Conflicts_: Multiple team members requesting time off on the identical calendar date.
  2. _Attached Notes_: Requests containing contextual notes or explanations from the employee.
     Approvers can approve unflagged routine items in one click while holding flagged items for individual review.
- **Individual Rejection Accountability**: Mass-rejection is prohibited. Every rejection must be decided individually or accompanied by an explicit reason for employee transparency and audit compliance.
- **Hierarchical Record Editing & Approval Escalation**:
  - Operational hierarchy follows `Team Lead -> Manager -> HR -> Admin`.
  - **Attendance Record Updates**:
    - _Team Lead_: Authorized to verify and update/edit attendance records for direct reports in their assigned team until payroll generation.
    - _Manager_: Authorized to verify and update/edit attendance records across all managed teams, with authority to adjust or override lead entries prior to payroll generation.
    - _HR / Admin_: Holds global org-wide override authority over all attendance records until payroll generation.
  - **Approval Step-In & Override**:
    - If a lower tier is delayed or unavailable, a higher tier in the chain (`Manager` over `TL`, `HR/Admin` over `Manager`) can step in to act on or override decisions, with the explicit actor role preserved in the immutable audit history.

### Organizational Structure & Role Topology

- **Universal Employee Persona**: Every user across all roles (Employee, Team Lead, Manager, HR Admin) is fundamentally an employee with self-attendance obligations. The 1-Tap Home Hero (`Mark Present`, `Work From Home`) is omnipresent on the Home screen across all roles when today is un-marked.
- **Unified Visual Identity Across Roles**: The application maintains a strictly unified visual identity across all roles, sharing the identical Anchor Navy primary palette, border density, and typography. Role-tinted color schemes ("rainbow UI") are prohibited. Role distinction is established purely via architectural layout (mobile column vs widescreen cockpit), content composition, and an explicit, quiet role badge anchor (`[Team Lead]`, `[Manager]`, `[HR / Admin]`) positioned beside the page title.
- **Topology Cardinality**:
  - _Admin Assignment_: Admins hold exclusive authority to define teams, appoint Team Leads, assign Reporting Managers, and allocate employee memberships.
  - _Team Lead Constraint_: A Team Lead is assigned to strictly **one** team (1:1 cardinality).
  - _Manager Span_: A Manager can oversee **multiple** teams and Team Leads (1:many cardinality).
  - _Reporting Chain_: Every employee reports upward through their assigned Team Lead to their designated Reporting Manager.
  - _New Team Approval Inheritance_: A newly created team automatically inherits the Organization Default chain (`team_id = null`) for every attendance code requiring approval. If the default chain requires a Team Lead stage and no lead has been appointed to the team, the stage is automatically skipped to the Reporting Manager or HR Admin.
  - _Topology Advisory_: A non-blocking informative banner surfaced during team creation or editing when no Team Lead or Manager has been designated, alerting HR of upward fallback routing.

### Daily Operations Home Cockpit (Zero-Exit Execution)

- Team Leads and Managers perform their entire routine daily responsibilities directly from the Home screen without navigating away:
  1. _Self Check-In_: 1-tap instant action at the top.
  2. _Actionable Approvals_: Inline batch-approve routine requests with conflict warning flags.
  3. _Team Today Roster_: Real-time roster showing present, WFH, on leave, and un-marked members, with direct 1-click inline action to record attendance on behalf of an un-marked team member.
- Dedicated routes (`/report`, `/employees`, `/approvals`, `/payroll-runs`) are reserved strictly for deep historical auditing, monthly reporting, and system configuration.

### HR Administration & High-Stakes Safeguards

- **Consolidated Administrative Workspaces**: To prevent top navigation sprawl (eliminating the 12-link header), administrative routes are grouped into 4 coherent functional hubs:
  - _People_: Directory, team assignments, Team Lead appointments, and onboarding invitations.
  - _Payroll_: Payroll runs, draft wage calculations, salary rules, and statutory register exports.
  - _Policies_: Attendance codes, approval chain routing, leave rules, and company holiday calendars.
  - _Settings_: Company profile (legal identity, address, tax registrations, logo), payslip templates, notification templates, and display aliases.
- **Customization Scope Matrix**:
  - _Org-Wide Only (Centrally Governed by HR)_: Company Profile, Payslip Template, Statutory Rates (PF % & cap, ESI % & threshold), Attendance Codes (codes, colors, payroll treatment), Holiday Calendar, Notification Templates, and Display Aliases.
  - _Org Default with Sparse Team Overrides_: Professional Tax (PT amount & threshold), Standard Period Days, Late LOP Ratio, Week-Off Patterns (5-day, 6-day, alternate Saturdays), Leave Rules (allowance, annual quota, rollover cap per leave code), and Approval Chains.
- **Comprehensive Run Snapshot Protection**:
  - At the moment a payroll run is created, the system snapshots all active salary rules, statutory parameters, week-off patterns, leave allowances, and custom deduction labels into `payroll_runs.rule_snapshot: jsonb`.
  - Past and active draft runs remain permanently insulated against subsequent administrative policy modifications, guaranteeing complete audit reproducibility.
- **Deliberate Friction on Irreversible Operations**:
  - _Publishing Payroll_: Requires a 2-step verification modal surfacing total net disbursement, employee count, and attendance conflict audits, followed by a mandatory `type "PUBLISH" to confirm` input before activating the permanent database immutability lock.
  - _Employee Offboarding_: Presents an explicit impact checklist detailing open leave auto-withdrawals, pending request rejections, and immediate authentication termination.
  - _Frictionless Routine Actions_: Core daily workflows (attendance check-ins, routine approvals, and team status updates) remain 1-click instant actions.

### Role-Based Access Control & Edge Case Fallbacks

- **Least-Privilege Role Boundaries**:
  - _Settings Confined Strictly to HR Admin_: Company profile, payslip templates, notification templates, attendance codes, approval chains, leave rules, and salary rules are exclusively writable by `hr_admin`. Team Leads and Managers hold zero write access to configuration settings.
  - _Codes Confined to HR_: Attendance code definitions, colors, and approval flags are exclusively administered under the HR Policies workspace; managers possess zero write privileges over org-wide codes.
  - _Compensation Confined to HR_: Base salary updates, salary rules, and payroll runs are exclusively administered by HR Admin. Team Leads and Managers possess zero read or write privileges over employee compensation data.
  - _Team Lead Scoped Write Access_: Team Leads hold database-enforced permissions to update attendance records strictly for direct reports in their assigned team prior to payroll run generation.
  - _Database-Level Same-Day Lockout_: PostgreSQL RLS restricts employee self-service attendance entries strictly to `CURRENT_DATE` in Asia/Kolkata. All past-date entries lock for employees and require TL, Manager, or HR intervention.
- **Resilient Edge Case Handling**:
  - _Unassigned Team Leads & Managers_: When a user holds a management role but lacks team assignments in `teams` or `manager_teams`, their Home cockpit renders an informative empty-state banner (`No teams assigned under your coverage yet. Please contact Admin.`) while preserving personal attendance, request tracking, and payslip access.
  - _Unassigned Employees_: If an employee record has no `team_id`, leave requests seamlessly fallback to the Org-Wide Default Chain (defaulting directly to HR Admin sign-off).
  - _Multi-Role Hierarchy_: Multi-role users inherit navigation and capabilities from their highest-ranked role (`hr_admin > manager > team_lead > employee`) without losing access to universal employee self-service.
  - _Persona Switcher_: An ergonomic viewport toggle allowing multi-role users to alternate between personal self-service and management cockpits without altering underlying session permissions.
