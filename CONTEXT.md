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
The count of approved days in a payroll period for which an employee is entitled to receive wages.
_Avoid_: Paid days, billable days

**Company Holiday**:
A centrally designated non-working day granted org-wide that automatically counts as a paid holiday without requiring individual attendance marking.
_Avoid_: Public holiday, official leave, bank holiday

**Optional Holiday**:
A designated floating holiday from a central roster that an employee can choose to observe, subject to quota and approval.
_Avoid_: Restricted holiday, elective holiday

**Approval Sweep**:
The daily scheduled background job that inspects pending leave requests and advances or auto-approves those exceeding their stage timeout.
_Avoid_: Timeout cron, escalation job, auto-tick

**Operational Timezone**:
The standardized corporate timezone (Asia/Kolkata) that dictates calendar day boundaries, cutoffs, and scheduled sweeps across client and server.
_Avoid_: Local time, server time, system clock

**Leave Accrual**:
The incremental monthly addition of earned casual leave entitlement into an employee's cumulative balance across the calendar year.
_Avoid_: Leave credit, monthly allotment

**Leave Rollover**:
The year-end transition on December 31 that carries forward unused leave balances into the new calendar year up to an admin-configured cap, lapsing any surplus.
_Avoid_: Year-end reset, carryover sweep, leave lapse

**Same-Day Attendance Window**:
The operational restriction limiting employee self-attendance logging strictly to the current calendar date in Asia/Kolkata.
_Avoid_: Backdated entry, retrospective check-in

**Manager Attendance Override**:
The privileged workflow enabling Managers and HR Admins to adjust or record attendance for past un-marked dates prior to payroll generation.
_Avoid_: Late entry approval, manual punch

**Unmarked Loss of Pay**:
The automated conversion of any past un-marked working day lacking an approved leave record into a payable day deduction during payroll run generation.
_Avoid_: Absent deduction, unexcused absence penalty

### Employee Lifecycle

**Join Date**:
The first calendar date on which an employee is on company payroll and eligible to log attendance.
_Avoid_: Start date, onboarding date

**Exit Date**:
The final working calendar date on which an employee is in service, after which they are ineligible to log attendance or accrue payable days.
_Avoid_: Relieving date, termination date, last working day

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

**Payroll Register**:
The comprehensive monthly export detailing attendance totals, gross earnings, itemized statutory deductions, and net disbursement for all employees in a payroll run.
_Avoid_: Payroll dump, salary sheet, wage report

**Payroll Adjustment**:
A corrective credit or deduction applied within a subsequent payroll run to rectify attendance or earnings discrepancies from a previously published immutable run.
_Avoid_: Retroactive edit, salary fix, retraction

**Statutory Deductions**:
Legally mandated employee withholdings comprising Provident Fund (PF), Employee State Insurance (ESI), Professional Tax (PT), and Tax Deducted at Source (TDS).
_Avoid_: Government taxes, mandatory cuts

**Basic Wage**:
The portion of base salary used as the calculation foundation for statutory deductions such as Provident Fund.
_Avoid_: Minimum wage, core salary

**Provident Fund**:
The mandatory social security retirement deduction calculated as a percentage of Basic Wage, subject to statutory wage ceilings.
_Avoid_: EPF, pension fund

**Employee State Insurance**:
The statutory healthcare benefit deduction applied to employees whose monthly gross remuneration falls within the statutory wage threshold.
_Avoid_: Medical insurance deduction

**Professional Tax**:
A state-level employment tax levied as a flat or slab-based monthly deduction.
_Avoid_: State tax, occupation tax

**Tax Deducted at Source**:
Income tax withheld on estimated annual personal income as determined by employee tax declarations or HR assessment.
_Avoid_: Income tax withholding, PAYE

## Design System & UX Conventions

### Anti-Sprawl Layout

A dense, utilitarian visual design rule forbidding multi-card dashboards, floating drop shadows, and oversized margins. All key metrics and collections must render in compact, bordered tabular rows (`Panel`, `StatRow`, data tables) with consistent single-pixel borders (`border bg-card`) and small corner radiuses (`rounded-md`, maximum 0.375rem).

### Typographic Scale

A strict 4-step hierarchy for all operational workflows:

- **Caption**: 11px (`text-[11px]`) for hints, timestamps, metadata labels, and statutory subtitles.
- **Body**: 12px (`text-xs`) for table cells, descriptions, form input values, and interactive items.
- **Subheading**: 14px (`text-sm font-medium`) for section headers, panel titles, and modal headers.
- **Title**: 16px (`text-base font-semibold tracking-tight`) for page titles and high-level summaries.

### Core Primitives

The standardized reusable interface building blocks:

- **Button**: Compact action trigger (`size="sm"` by default in tables/action bars, `size="default"` for primary single-action forms).
- **Input**: Standard single-line form entry (`h-9` or `h-8` in filters).
- **StatusChip**: Normalized semantic indicator for lifecycle and workflow states.
- **Panel**: Compact single-pixel bordered container with standardized header and content padding.
- **DataTable**: Dense, horizontally scrollable tabular display with sticky headers and tabular numerals (`tabular-nums`).

### Unified Status Language

All operational status representations across the application must use a unified visual schema:

- **Geometry**: Boxed compact radius (`rounded`, 0.25rem), padding `px-1.5 py-0.5`, typography `text-[11px] font-medium leading-none`. Rounded pill shapes are prohibited.
- **Semantic Intents**:
  - `neutral`: Muted outline (`bg-muted/50 border-border text-muted-foreground`) for Active account, Withdrawn leave, Optional holiday.
  - `pending` / `warning`: Amber outline (`bg-amber-500/10 border-amber-500/30 text-amber-700 dark:text-amber-400`) for Pending First Login, Draft Payroll, Applied / Approval Waiting.
  - `info`: Sky/Blue outline (`bg-sky-500/10 border-sky-500/30 text-sky-700 dark:text-sky-400`) for Finalized Payroll, In-Review.
  - `success`: Emerald outline (`bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-400`) for Approved Leave, Published Payroll, Mandatory Holiday.
  - `danger`: Red outline (`bg-destructive/10 border-destructive/30 text-destructive`) for Rejected Leave, Offboarded Account, Loss of Pay.
- **Attendance Code Passthrough**: Dynamic attendance codes (`P`, `WFH`, `CL`, etc.) retain their distinct hue while matching the exact same geometry and border density.

### Theme & Viewport Adaptation

- **Theme Strategy**: Dual-mode OKLCH token mapping with system default (`prefers-color-scheme`), persistable user toggle (System / Light / Dark), and zero-FOUC initialization.
- **Viewport Architecture**:
  - _Mobile-First Persona_ (Employee Home, Mark Attendance, My Requests, My Payslips): Constrained centered column (`max-w-xl sm:max-w-2xl`) with thumb-friendly touch targets.
  - _Desktop Admin Persona_ (Report, Payroll Runs, Employees & Teams, Holidays): Fluid widescreen (`max-w-[1600px]`) with horizontal scrolling tables and sticky primary keys.
  - _Navigation Breakdown_: Below `md` (768px), navigation items must collapse into a clean slide-out drawer rather than wrapping across header lines.

### Employee Interaction Minimization

- **1-Tap Home Hero**: When today is un-marked, Employee Home must display direct instant-action buttons (`Mark Present (Office)`, `Work From Home`) requiring exactly 1 tap without navigating away or opening modal forms.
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
- **Topology Cardinality**:
  - _Admin Assignment_: Admins hold exclusive authority to define teams, appoint Team Leads, assign Reporting Managers, and allocate employee memberships.
  - _Team Lead Constraint_: A Team Lead is assigned to strictly **one** team (1:1 cardinality).
  - _Manager Span_: A Manager can oversee **multiple** teams and Team Leads (1:many cardinality).
  - _Reporting Chain_: Every employee reports upward through their assigned Team Lead to their designated Reporting Manager.

### Daily Operations Home Cockpit (Zero-Exit Execution)

- Team Leads and Managers perform their entire routine daily responsibilities directly from the Home screen without navigating away:
  1. _Self Check-In_: 1-tap instant action at the top.
  2. _Actionable Approvals_: Inline batch-approve routine requests with conflict warning flags.
  3. _Team Today Roster_: Real-time roster showing present, WFH, on leave, and un-marked members, with direct 1-click inline action to record attendance on behalf of an un-marked team member.
- Dedicated routes (`/report`, `/employees`, `/approvals`, `/payroll-runs`) are reserved strictly for deep historical auditing, monthly reporting, and system configuration.

### HR Administration & High-Stakes Safeguards

- **Consolidated Administrative Workspaces**: To prevent top navigation sprawl (eliminating the 12-link header), administrative routes are grouped into 3 coherent functional hubs:
  - _People_: Directory, team assignments, Team Lead appointments, and onboarding invitations.
  - _Payroll_: Payroll runs, draft wage calculations, salary rules, and statutory register exports.
  - _Policies_: Attendance codes, approval chain routing, and company holiday calendars.
- **Deliberate Friction on Irreversible Operations**:
  - _Publishing Payroll_: Requires a 2-step verification modal surfacing total net disbursement, employee count, and attendance conflict audits, followed by a mandatory `type "PUBLISH" to confirm` input before activating the permanent database immutability lock.
  - _Employee Offboarding_: Presents an explicit impact checklist detailing open leave auto-withdrawals, pending request rejections, and immediate authentication termination.
  - _Frictionless Routine Actions_: Core daily workflows (attendance check-ins, routine approvals, and team status updates) remain 1-click instant actions.

### Role-Based Access Control & Edge Case Fallbacks

- **Least-Privilege Role Boundaries**:
  - _Codes Confined to HR_: Attendance code definitions, colors, and approval flags are exclusively administered under the HR Policies workspace; managers possess zero write privileges over org-wide codes.
  - _Compensation Confined to HR_: Base salary updates, salary rules, and payroll runs are exclusively administered by HR Admin. Team Leads and Managers possess zero read or write privileges over employee compensation data.
  - _Team Lead Scoped Write Access_: Team Leads hold database-enforced permissions to update attendance records strictly for direct reports in their assigned team prior to payroll run generation.
  - _Database-Level Same-Day Lockout_: PostgreSQL RLS restricts employee self-service attendance entries strictly to `CURRENT_DATE` in Asia/Kolkata. All past-date entries lock for employees and require TL, Manager, or HR intervention.
- **Resilient Edge Case Handling**:
  - _Unassigned Team Leads & Managers_: When a user holds a management role but lacks team assignments in `teams` or `manager_teams`, their Home cockpit renders an informative empty-state banner (`No teams assigned under your coverage yet. Please contact Admin.`) while preserving personal attendance, request tracking, and payslip access.
  - _Unassigned Employees_: If an employee record has no `team_id`, leave requests seamlessly fallback to the Org-Wide Default Chain (defaulting directly to HR Admin sign-off).
  - _Multi-Role Hierarchy_: Multi-role users inherit navigation and capabilities from their highest-ranked role (`hr_admin > manager > team_lead > employee`) without losing access to universal employee self-service.
  - _Persona Switcher_: An ergonomic viewport toggle allowing multi-role users to alternate between personal self-service and management cockpits without altering underlying session permissions.
