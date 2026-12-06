# CheckInDaily: Comprehensive Product & Architecture Guide

A definitive product, engineering, and operational guide for **CheckInDaily** — an enterprise-grade Human Resource Management System (HRMS), granular timekeeping platform, configurable multi-stage leave approval engine, and statutory Indian payroll processing system.

---

## Table of Contents

1. [Executive Summary & Core Principles](#1-executive-summary--core-principles)
2. [Role-Based Access Control (RBAC) & Authority Topology](#2-role-based-access-control-rbac--authority-topology)
   - [2.1 Roles & Personas](#21-roles--personas)
   - [2.2 Hierarchy Cardinality & Organizational Topology](#22-hierarchy-cardinality--organizational-topology)
   - [2.3 Canonical 33-Permission Matrix](#23-canonical-33-permission-matrix)
   - [2.4 Dual-Layer Security Architecture (UI vs PostgreSQL RLS)](#24-dual-layer-security-architecture-ui-vs-postgresql-rls)
3. [Comprehensive Product Feature Catalog](#3-comprehensive-product-feature-catalog)
   - [Module 1: Timekeeping, Work Sessions & Attendance Tracking](#module-1-timekeeping-work-sessions--attendance-tracking)
   - [Module 2: Leave & Request Management Engine](#module-2-leave--request-management-engine)
   - [Module 3: People Directory, Documents & Lifecycle Operations](#module-3-people-directory-documents--lifecycle-operations)
   - [Module 4: Employee Offboarding & Full & Final (F&F) Settlement](#module-4-employee-offboarding--full--final-ff-settlement)
   - [Module 5: Indian Statutory Payroll & Compliance Engine](#module-5-indian-statutory-payroll--compliance-engine)
   - [Module 6: Administration, Governance, Policies & System Health](#module-6-administration-governance-policies--system-health)
4. [End-to-End User Flows](#4-end-to-end-user-flows)
   - [Flow 1: Daily Employee Lifecycle (Punch, Breaks, Leave, Payslip)](#flow-1-daily-employee-lifecycle)
   - [Flow 2: Approver & Management Cockpit Workflow](#flow-2-approver--management-cockpit-workflow)
   - [Flow 3: Leave Request & Multi-Stage Approval Routing](#flow-3-leave-request--multi-stage-approval-routing)
   - [Flow 4: Monthly Payroll Processing Lifecycle](#flow-4-monthly-payroll-processing-lifecycle)
   - [Flow 5: Employee Onboarding to Offboarding Lifecycle](#flow-5-employee-onboarding-to-offboarding-lifecycle)
5. [Logical System Flow & State Machines](#5-logical-system-flow--state-machines)
   - [5.1 Work Session & Attendance State Machine](#51-work-session--attendance-state-machine)
   - [5.2 Leave Request Lifecycle State Machine](#52-leave-request-lifecycle-state-machine)
   - [5.3 Payroll Run & Payslip Lifecycle State Machine](#53-payroll-run--payslip-lifecycle-state-machine)
   - [5.4 Offboarding & F&F Settlement State Machine](#54-offboarding--ff-settlement-state-machine)
   - [5.5 System Logical Data Architecture](#55-system-logical-data-architecture)
6. [Business Rules, Statutory Formulas & Invariants](#6-business-rules-statutory-formulas--invariants)
   - [6.1 Attendance Aggregation & Payable Days](#61-attendance-aggregation--payable-days)
   - [6.2 Indian Statutory Deductions (PF, ESI, PT, TDS)](#62-indian-statutory-deductions-pf-esi-pt-tds)
   - [6.3 Leave Accrual & Rollover Engine](#63-leave-accrual--rollover-engine)
   - [6.4 Full & Final Settlement (Gratuity & Encashment)](#64-full--final-settlement-gratuity--encashment)

---

## 1. Executive Summary & Core Principles

**CheckInDaily** is a single-tenant operational platform engineered for workforce management and payroll compliance under Indian labor regulations. Built on **TanStack Start v1 (React 19, Vite)** and **Supabase PostgreSQL**, the platform guarantees determinism, mathematical verifiability, and zero unauthenticated data leaks.

```mermaid
flowchart LR
    A["Client UI (TanStack Start)"] -->|"Privileged RPC (createServerFn)"| B["Server Functions"]
    B -->|"SECURITY DEFINER & RLS"| C["PostgreSQL Database"]
    C -->|"Audit Triggers & Constraints"| D["Immutable Data Layer"]
    C -->|"pg_cron Automated Sweeps"| E["Background Engines"]
    B -->|"Private S3 Protocol"| F["Encrypted Document Storage"]
    B -->|"Outgoing Webhook"| G["Zoho Cliq Channels"]
```

### Core Design Tenets

1. **Zero-AI Determinism**: Business logic, wage math, statutory withholdings, and approval routings are executed exclusively via pure, deterministic TypeScript and SQL functions. No LLMs or heuristic algorithms influence operational numbers.
2. **Database as the Sole Security Boundary**: Client-side routing (`canReachPath`) provides navigation ergonomics; the authoritative security perimeter is enforced at the database layer via PostgreSQL **Row-Level Security (RLS)**, column-level `GRANT` revocations (e.g. `base_salary`), and `SECURITY DEFINER` stored procedures.
3. **Run Snapshotting & Post-Publish Immutability**: Modifying salary rules, attendance codes, or employee profiles never alters past payroll records. When a payroll run is drafted, active rules are frozen into `payroll_runs.rule_snapshot` (JSONB). Once published, database triggers lock the run and payslips against mutation.
4. **Anti-Sprawl Utilitarian UX**: Strict adherence to compact density guidelines defined in [CONTEXT.md](file:///C:/Users/HP/Projects/daily-check-in/CONTEXT.md): single-pixel hairlines (`border-border`), zero drop shadows (`shadow-none`), uniform 4px corner radiuses (`rounded-md`), zero decorative gradients, and an accessible 4-step typographic hierarchy.
5. **Operational Timezone Anchorage**: All day boundaries, punch intervals, attendance deadlines, and scheduled background sweeps are anchored strictly to **Asia/Kolkata (IST • UTC+05:30)**.

---

## 2. Role-Based Access Control (RBAC) & Authority Topology

The access model decouples **system roles**, **structural management relationships**, and **operational scopes** to enforce least-privilege data access across all organizational layers.

### 2.1 Roles & Personas

The system defines 5 roles in [src/lib/roles.ts](file:///C:/Users/HP/Projects/daily-check-in/src/lib/roles.ts) and [src/lib/permissions.ts](file:///C:/Users/HP/Projects/daily-check-in/src/lib/permissions.ts):

| Role Key    | Display Name | Core Responsibility                                                                                                                                         |
| :---------- | :----------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `employee`  | Employee     | Baseline role assigned to all authenticated accounts. Self-attendance logging, leave applications, expense claims, tax declarations, and payslip downloads. |
| `team_lead` | Team Lead    | Frontline operational manager assigned strictly 1:1 to a single team. Attendance verification, stage-1 leave reviews, and team work-hour tracking.          |
| `manager`   | Manager      | Multi-team operational executive (1:many teams). Cross-department approvals, attendance overrides, onboarding execution, and team reporting.                |
| `hr_admin`  | HR Admin     | Organization-wide administrator. Compensation modeling, salary rules, approval chains, company profile, payroll execution, F&F settlements, and policies.   |
| `admin`     | Admin        | Technical platform governance. Role assignments, system health, audit log inspection, and global configuration.                                             |

#### Structural Relationship Personas

- **Skip-Level Manager**: Defined dynamically by `employees.skip_level_manager_id`. Grants out-of-band override authority over skip-level reports' leave requests and attendance adjustments without requiring a separate role key.
- **Settled Alumni**: Departed personnel whose offboarding lifecycle reaches `alumni` status. Access is restricted strictly to a 90-day read-only **Alumni Vault** (`/home`, `/my-payslips`, `/my-documents`, `/profile`) with all corporate directories and action triggers stripped.

---

### 2.2 Hierarchy Cardinality & Organizational Topology

```mermaid
graph TD
    HR["HR Admin (Kavita Rao)<br/>Global Governance & Payroll"]
    ADM["System Admin<br/>Roles, Health & Audit"]
    MGR["Manager (Vikramaditya S.)<br/>1:Many Departments Span"]

    HR --- ADM
    HR --> MGR

    TL1["Team Lead: Frontend<br/>(Arjun Mehta - 1:1)"]
    TL2["Team Lead: Backend<br/>(Deepika Raman - 1:1)"]
    TL3["Team Lead: DevOps<br/>(Siddharth Sen - 1:1)"]
    TL4["Team Lead: Design<br/>(Meenakshi S. - 1:1)"]

    MGR --> TL1
    MGR --> TL2
    MGR --> TL3
    MGR --> TL4

    M1["Frontend Members (Direct Reports)"]
    M2["Backend Members (Direct Reports)"]
    M3["DevOps Members (Direct Reports)"]
    M4["Design Members (Direct Reports)"]

    TL1 --> M1
    TL2 --> M2
    TL3 --> M3
    TL4 --> M4

    M1 -.->|"Skip-Level Escalation"| MGR
    M2 -.->|"Skip-Level Escalation"| MGR
    M3 -.->|"Skip-Level Escalation"| MGR
    M4 -.->|"Skip-Level Escalation"| MGR
```

1. **Universal Employee Persona**: Every user across all tiers is fundamentally an employee with mandatory daily self-attendance obligations.
2. **Team Lead Constraint (1:1)**: A Team Lead is bound strictly to one department via `teams.lead_employee_id`.
3. **Manager Span (1:Many)**: A Manager oversees multiple departments via the junction table `manager_teams`.
4. **Hierarchical Escalation Fallback**:
   - Members report to their Team Lead (`reporting_manager_id`).
   - If a team has no appointed Team Lead, requests automatically skip upward to the designated Reporting Manager or HR Admin.
5. **Zero-Admin Guardrail**: A PostgreSQL database trigger (`trg_guard_last_hr_admin`) prevents the deletion or demotion of the final remaining active `hr_admin` user.

---

### 2.3 Canonical 33-Permission Matrix

The single source of truth is defined in [src/lib/permissions.ts](file:///C:/Users/HP/Projects/daily-check-in/src/lib/permissions.ts) and synchronized with database migration `0068_permissions_catalogue.sql`. Permissions resolve across 4 hierarchical scopes:

- **`self` (Rank 0)**: Restricted strictly to the authenticated employee's own records.
- **`team` (Rank 1)**: Scoped to members of the caller's led team (`teams.lead_employee_id`).
- **`managed` (Rank 2)**: Scoped across all teams linked to the manager in `manager_teams`.
- **`org` (Rank 3)**: Organization-wide scope across all employees and records.

| Permission Key           | Description                           | Employee | Team Lead |  Manager  | HR Admin | Admin |
| :----------------------- | :------------------------------------ | :------: | :-------: | :-------: | :------: | :---: |
| `attendance.mark`        | Check in, check out, breaks           |  `self`  |  `self`   |  `self`   |  `self`  |   —   |
| `leave.apply`            | Apply for leave / WFH                 |  `self`  |  `self`   |  `self`   |  `self`  |   —   |
| `regularization.request` | Regularize missed punches             |  `self`  |  `self`   |  `self`   |  `self`  |   —   |
| `reimbursement.claim`    | Submit expense claims                 |  `self`  |  `self`   |  `self`   |  `self`  |   —   |
| `payslip.view`           | View published payslips               |  `self`  |  `self`   |  `self`   |  `self`  |   —   |
| `documents.view`         | View personal HR documents            |  `self`  |  `self`   |  `self`   |  `self`  |   —   |
| `people.view`            | View directory & employee profiles    |    —     |  `team`   | `managed` |  `org`   |   —   |
| `attendance.correct`     | Correct/override attendance           |    —     |  `team`   | `managed` |  `org`   |   —   |
| `request.approve`        | Approve/reject leave & expenses       |    —     |  `team`   | `managed` |  `org`   |   —   |
| `reports.attendance`     | Access monthly attendance reports     |    —     |  `team`   | `managed` |  `org`   |   —   |
| `worktime.view`          | View daily hours & session logs       |    —     |  `team`   | `managed` |  `org`   |   —   |
| `worktime.edit`          | Edit sessions / punch on behalf       |    —     |     —     | `managed` |  `org`   |   —   |
| `people.edit`            | Update employee master records        |    —     |     —     |     —     |  `org`   |   —   |
| `people.onboard`         | Onboard single/bulk employees         |    —     |     —     | `managed` |  `org`   |   —   |
| `people.offboard`        | Initiate separation & clearance       |    —     |     —     |     —     |  `org`   |   —   |
| `teams.manage`           | Manage departments & lead bindings    |    —     |     —     |     —     |  `org`   |   —   |
| `leave.balance.adjust`   | Manual leave credit / import          |    —     |     —     |     —     |  `org`   |   —   |
| `policies.manage`        | Manage codes, chains, shifts, rules   |    —     |     —     |     —     |  `org`   |   —   |
| `documents.manage`       | Upload/verify compliance docs         |    —     |     —     |     —     |  `org`   |   —   |
| `letters.issue`          | Generate/issue formal HR letters      |    —     |     —     |     —     |  `org`   |   —   |
| `assets.manage`          | Assign & track hardware/assets        |    —     |     —     |     —     |  `org`   |   —   |
| `reports.hr`             | Executive headcount & stat reports    |    —     |     —     |     —     |  `org`   |   —   |
| `announcements.send`     | Dispatch in-app & Cliq broadcasts     |    —     |     —     |     —     |  `org`   | `org` |
| `salary.view`            | View compensation CTC & baselines     |    —     |     —     |     —     |  `org`   |   —   |
| `salary.edit`            | Edit employee base salaries           |    —     |     —     |     —     |  `org`   |   —   |
| `payroll.run`            | Draft & calculate payroll runs        |    —     |     —     |     —     |  `org`   |   —   |
| `payroll.publish`        | Lock, publish & generate PDF slips    |    —     |     —     |     —     |  `org`   |   —   |
| `fnf.settle`             | Settle F&F accounts & generate notice |    —     |     —     |     —     |  `org`   |   —   |
| `statutory.export`       | Export EPF ECR, ESIC, PT returns      |    —     |     —     |     —     |  `org`   |   —   |
| `roles.assign`           | Grant/revoke system roles             |    —     |     —     |     —     |  `org`   | `org` |
| `settings.manage`        | Organization profile & branding       |    —     |     —     |     —     |  `org`   | `org` |
| `system.health`          | Monitor cron jobs & dead-man snitch   |    —     |     —     |     —     |  `org`   | `org` |
| `audit.view`             | View immutable audit ledger           |    —     |     —     |     —     |  `org`   | `org` |

---

### 2.4 Dual-Layer Security Architecture (UI vs PostgreSQL RLS)

```mermaid
flowchart TD
    Req["User Request"] --> L1["Layer 1: UI Route Guard (canReachPath in src/lib/nav.ts)"]
    L1 -->|Denied| F403["Render Access Denied Screen / Redirect"]
    L1 -->|Allowed| L2["Layer 2: Server Functions (createServerFn RPC)"]
    L2 --> L3["Session & Identity Validation (auth.uid(), user_roles)"]
    L3 --> L4["Layer 3: PostgreSQL Row-Level Security (RLS) & Column Grants"]
    L4 -->|"SECURITY DEFINER Stored Helpers"| DB[(PostgreSQL Database)]
```

1. **Client Ergonomics (`canReachPath`)**:
   - Defined in [src/lib/nav.ts](file:///C:/Users/HP/Projects/daily-check-in/src/lib/nav.ts).
   - Dynamically calculates the union of accessible routes for multi-role holders.
   - Restricts route entry before network calls are dispatched.
2. **Database Security Perimeter (RLS & Grants)**:
   - Evaluated unconditionally on every SQL transaction.
   - Sensitive columns (such as `employees.base_salary`) have `SELECT` privileges explicitly revoked from the `authenticated` database role. Reads must flow through server functions operating with elevated service-role privileges.
   - Direct client `UPDATE` and `DELETE` on `leave_requests` and `payslips` are completely revoked; state transitions can only execute through dedicated stored procedures.

---

## 3. Comprehensive Product Feature Catalog

### Module 1: Timekeeping, Work Sessions & Attendance Tracking

- **1-Tap Home Hero Masthead**: Displays authoritative human-first current date (Asia/Kolkata), real-time status indicator, and instant 1-tap actions (`Mark Present (Office)`, `Work From Home`) requiring zero modal navigation.
- **Granular Work Sessions**: Contiguous punch sessions tracking `check_in_at` and `check_out_at`. Supports multiple work sessions per day for split shifts.
- **Break Management**: Mid-session break tracking categorizing intervals (`lunch`, `tea/coffee`, `personal`) with automated gross, break, and net worked minute derivations.
- **Same-Day Attendance Window**: Strict validation allowing self-attendance logging exclusively on the current calendar date in Asia/Kolkata.
- **Past Un-Marked Lockout & Manager Override**: Past dates lock for employee self-service. Only Team Leads, Managers, and HR Admins can perform retrospective attendance overrides prior to payroll batch generation.
- **Attendance Regularization**: Dedicated workflow allowing employees to submit missed punch rectification requests with attached reasons for managerial approval.
- **Automated Loss of Pay (LOP) Evaluation**: Converts past unmarked working dates lacking approved leave into payable day deductions during payroll runs.

### Module 2: Leave & Request Management Engine

- **Attendance Codes Catalog**: Dynamic repository of status codes (`P`, `WFH`, `CL`, `SL`, `PL`, `WO`, `PH`, `OD`, `HCL`, `CCL`, `LWP`). Configurable label, display color, approval requirements, and payroll treatment (`paid_working`, `paid_non_working`, `unpaid_loss_of_pay`, `leave_deduction`) with dynamic `CodeTreatmentMap` weighting (supporting customized decimal day weights, such as `HCL` = 0.5 or custom codes, resolving via `weightFor`).
- **Sparse Leave Rule Inheritance**: Configures monthly allowances, annual quotas, and carry-forward limits at the organization level, with nullable team-level overrides (e.g. 24/7 on-call DevOps team).
- **Multi-Stage Approval Chains**: Visual routing designer mapping attendance codes to sequential reviewer stages (`team_lead`, `manager`, `hr_admin`) with configurable timeout thresholds (1–365 days).
- **Automatic Stage Skipping & Escalation**: Intelligently skips unassigned reviewer roles; escalates to HR Admin if all stages are skippable, eliminating request deadlocks.
- **Automated Timeout Sweeps**: Daily background automation (`/api/public/cron/approval-timeouts`) that claims expired stages, records `auto_approved` audit events, and advances the workflow.
- **Batch Approvals with Conflict Checks**: Enables approvers to batch-approve routine requests in 1 click while automatically warning of date collisions and attached employee notes.
- **Comp-Off Credit Engine**: Automatically accrues compensatory leave tokens when approved working entries are recorded on scheduled Company Holidays or Week-Offs.

### Module 3: People Directory, Documents & Lifecycle Operations

- **Central People Directory**: Comprehensive employee records detailing corporate IDs, team memberships, direct leads, skip-level approvers, and statutory IDs (PAN, UAN, ESI IP).
- **Dual Onboarding Engine**:
  - _Single Onboarding_: Direct creation with automatic Supabase Auth invitation dispatch.
  - _Bulk Spreadsheet Onboarding_: Uploads CSV/XLSX rosters, executes pre-flight database validation (unique emails, employee codes, team resolutions), and records atomic batch imports.
- **Onboarding Checklist & Probation Review**: Task templates (hardware provisioning, compliance training, tax submission) with automated reminder sweeps and probation review tracking.
- **Asset Management**: Full asset register (laptops, monitors, access tokens) tracking serial numbers, employee custody, and physical condition upon return.
- **Corporate HR Letter Generator**: Templated issuance of formal documents (Appointment Letters, Confirmation, Salary Revision, Relieving & Experience) with automated sequential numbering (`KRO/LTR/2026/...`).
- **Digital Document Vault**: Categorized employee document uploads (ID proofs, educational certificates, contracts) with compliance verification flags and expiry monitors.
- **Reimbursement Claims**: Multi-category expense submission (Travel, Client Entertainment, Hardware, Wellness) with receipt attachment, managerial approval, and payroll sync.
- **Dual-Regime Tax Declarations**: Self-service tax investment declarations supporting the New and Old Tax Regimes under the Indian Income Tax Act (Sections 80C, 80D, HRA, Home Loan Interest, Chapter VI-A).

### Module 4: Employee Offboarding & Full & Final (F&F) Settlement

- **5-Stage Offboarding State Machine**: Governs departing personnel through `active` $\rightarrow$ `notice_period` $\rightarrow$ `clearance_pending` $\rightarrow$ `settlement_drafted` $\rightarrow$ `settled_and_archived`.
- **Departmental Clearance Checkpoints**: Itemized clearance approvals across IT Hardware, Finance, Security/Badge, and Knowledge Transfer.
- **Dedicated Off-Cycle F&F Calculation Engine**:
  - _Prorated Salary_: Calculates earnings for days worked in the final partial month.
  - _Leave Encashment_: Automatically computes encashment of accumulated Privilege Leave (PL) balances based on configured wage divisors.
  - _Statutory Gratuity_: Automatically computes gratuity under the Payment of Gratuity Act 1972 ($15/26 \times \text{Last Drawn Basic} \times \text{Completed Years}$) for tenures exceeding 5 years.
  - _Notice Shortfall Recovery_: Calculates wage recovery for unserved notice period days.
  - _Asset Deduction_: Integrates unreturned or damaged hardware deductions.
- **Recovery Demand Notices**: Formally generates legal deficit notices when total liabilities and recoveries exceed final earnings.
- **Alumni Vault Provisioning**: Immediately upon settlement, deactivates active operational access and activates a 90-day secure self-service portal for past payslip and relieving letter downloads.

### Module 5: Indian Statutory Payroll & Compliance Engine

- **Indian Statutory Withholdings**:
  - _Provident Fund (EPF)_: 12% of Basic Wage, supporting statutory ₹15,000 wage ceiling (₹1,800/month cap) or uncapped enterprise contributions.
  - _Employee State Insurance (ESIC)_: 0.75% deduction for employees whose gross wages are $\le \text{₹21,000/month}$.
  - _Professional Tax (PT)_: Parameterized slab deductions (e.g. Karnataka ₹200 for gross $\ge \text{₹15,000}$).
  - _Tax Deducted at Source (TDS)_: Regime-aware monthly withholding or HR-assessed flat deduction.
- **Implicit Week-Off Evaluation**: Automatically recognizes scheduled weekly non-working days as payable days during payroll computation without requiring manual attendance marks or database bloat.
- **Company Holiday Integration**: Centrally designated mandatory holidays automatically credit as paid days for active employees.
- **Pre-Calculation Blocker Audit**: Pre-flight audit engine enforcing two zero-tolerance calculation gates:
  1. _Pending Leave Blocker_: Prohibits calculation while unresolved leave requests exist in the period.
  2. _Missing Salary Blocker_: Prohibits calculation for active employees lacking configured base salaries.
- **Typographic Payslip PDF Generation**: Generates pixel-perfect, dependency-free A4 PDF payslips featuring official corporate letterhead, CIN, GSTIN, PAN, and Indian IT Act legal disclaimers.
- **Pilot Reconciliation Engine**: Side-by-side reconciliation interface comparing newly calculated runs against historical legacy payroll registers to eliminate pilot migration variances.
- **Statutory Reporting Exports**: Generates official export formats:
  - EPF Electronic Challan cum Return (ECR) text files.
  - ESIC Monthly Contribution filings.
  - State Professional Tax statement.
  - Comprehensive Monthly Payroll Register (`.xlsx` / `.csv`).

### Module 6: Administration, Governance, Policies & System Health

- **Company Profile Master**: Singleton entity record storing registered corporate title, brand alias, CIN, GSTIN, PAN, corporate registered office, and authorized signatory.
- **Shift & Location Management**: Multi-location branch directory mapping localized shifts, work patterns, and regional holiday calendars.
- **Scheduled Automation Health (Dead-Man's Snitch)**: Real-time telemetry dashboard watching the app's scheduled jobs. There are 11 in all (work sessions, approval timeouts, offboarding advance, leave accrual, leave rollover, alumni expiry, retention, document expiry, probation review, overdue F&F alert, stale bulk-upload cleanup); the dashboard flags late or failing runs for eleven of them (all but the stale bulk-upload cleanup, plus comp-off expiry) and offers manual trigger overrides and failure alerts.
- **Statutory Data Retention & Archival**: Configurable data retention policies (e.g. 8 years for payroll and statutory tax records) with automated archival staging and irreversible purge safety locks.
- **Immutable Append-Only Audit Log**: Comprehensive security and operational event trail recording actor identities, roles, IP metadata, before/after values, and timestamps.

---

## 4. End-to-End User Flows

### Flow 1: Daily Employee Lifecycle

```mermaid
sequenceDiagram
    autonumber
    actor Emp as Employee
    participant UI as Web Client (/home, /mark)
    participant Srv as Server Function (createServerFn)
    participant DB as Supabase PostgreSQL

    Note over Emp,UI: Morning Arrival (Asia/Kolkata)
    Emp->>UI: Opens Home Cockpit
    UI->>UI: Evaluates Today's Attendance State
    alt Today Un-Marked
        Emp->>UI: 1-Tap "Mark Present (Office)"
        UI->>Srv: punchCheckIn({ employeeId, location })
        Srv->>DB: INSERT into attendance_entries & work_sessions
        DB-->>UI: Confirmed (StatusChip: Present)
    end

    Note over Emp,UI: Midday Lunch / Break
    Emp->>UI: Clicks "Start Lunch Break"
    UI->>Srv: startBreak({ sessionId, kind: 'lunch' })
    Srv->>DB: INSERT into work_breaks (started_at)
    Emp->>UI: Clicks "End Lunch Break"
    UI->>Srv: endBreak({ breakId })
    Srv->>DB: UPDATE work_breaks (ended_at, minutes)

    Note over Emp,UI: Evening Departure
    Emp->>UI: Clicks "Check Out"
    UI->>Srv: punchCheckOut({ sessionId })
    Srv->>DB: UPDATE work_sessions (check_out_at, worked_minutes)
    DB-->>UI: Daily Work Summary Recorded
```

---

### Flow 2: Approver & Management Cockpit Workflow

```mermaid
flowchart TD
    Start["Manager / Team Lead Opens /home Cockpit"] --> Roster["Inspect Today's Team Roster"]
    Roster --> Unmarked{"Are any direct reports un-marked?"}
    Unmarked -->|Yes| InlineMark["1-Click Record Attendance on Report's Behalf (Pre-Payroll)"]
    Unmarked -->|No| Inbox["Inspect Pending Approval Inbox (/approvals)"]

    Inbox --> ConflictCheck["Batch Approval Modal: Automatic Conflict Audit"]
    ConflictCheck --> Flags{"Conflicts Detected?<br/>(Date overlap or employee note)"}
    Flags -->|No Conflicts| BatchApprove["1-Click Atomic Batch Approval"]
    Flags -->|Conflict Flagged| SplitAction["Approve Routine Items; Hold Flagged for Deep Inspection"]

    SplitAction --> Decision{"Review Flagged Request"}
    Decision -->|Approve| Adv["Advance to Next Stage / Finalize"]
    Decision -->|Reject| Rej["Mandatory Rejection Reason Provided (Audit Logged)"]
```

---

### Flow 3: Leave Request & Multi-Stage Approval Routing

```mermaid
sequenceDiagram
    autonumber
    actor Emp as Submitting Employee
    participant Chain as Approval Chain Engine
    actor TL as Step 1: Team Lead
    actor MGR as Step 2: Manager
    participant Sweep as Nightly Timeout Sweep (Cron)
    actor HR as Fallback: HR Admin

    Emp->>Chain: Submits Casual Leave (CL) for Date X
    Chain->>Chain: Resolves Active Chain (Team Override > Org Default)
    Chain->>Chain: Inspects Actionable Reviewers

    alt Reviewer Present
        Chain->>TL: Enters Step 1 (Stage Timeout: 2 Days)
        alt Lead Approves within 2 Days
            TL->>Chain: Step 1 Approved
            Chain->>MGR: Enters Step 2 (Stage Timeout: 3 Days)
            MGR->>Emp: Step 2 Approved (Status: Approved)
        else Timeout Elapsed
            Sweep->>Chain: Auto-claims expired stage
            Chain->>HR: Escalates Stage to HR Admin
            HR->>Emp: Administrative Final Sign-Off
        end
    else No Team Lead Appointed
        Chain->>Chain: Automatically Skips Step 1 (Logs 'skipped' event)
        Chain->>MGR: Directly enters Step 2 (Reporting Manager)
    end
```

---

### Flow 4: Monthly Payroll Processing Lifecycle

```mermaid
sequenceDiagram
    autonumber
    actor HR as HR Admin
    participant UI as Payroll Runs (/payroll-runs)
    participant Blocker as Pre-Flight Blocker Auditor
    participant Calc as Deterministic Payroll Engine
    participant PDF as PDF Storage Engine
    participant DB as Database Immutability Trigger

    HR->>UI: Initiate New Payroll Run (Period & Team Scope)
    UI->>DB: Freeze Active Salary Rules into rule_snapshot (JSONB)
    UI->>Blocker: Run Pre-Calculation Validation Gate

    alt Pending Leave or Missing Salary Detected
        Blocker-->>UI: Gate Locked (Surfaces items requiring attention)
        HR->>UI: Resolve blockers or record explicit signed override
    end

    HR->>Calc: Trigger "Calculate Wages"
    Calc->>DB: Fetch Scoped Attendance, LOP & Leave Balances
    Calc->>Calc: Compute Gross, Basic, PF, ESI, PT, TDS & Net Pay
    Calc->>DB: Bulk Upsert Draft Payslips
    HR->>UI: Review Draft Ledger & Adjust Custom Deductions

    HR->>UI: Click "Finalize Payroll Run"
    UI->>DB: Lock Calculations (Status: Finalized)

    HR->>UI: Click "Publish Payslips" (Requires 2-step verification & confirmation input)
    UI->>PDF: Generate Typographic A4 PDFs & Upload to Private Storage Bucket
    UI->>DB: Set Status = 'published' (Permanent Immutability Lock Activated)
    DB->>DB: trg_protect_published_payroll Prevents Any Subsequent Mutations
    UI-->>HR: Dispatch Employee In-App & Cliq Notifications
```

---

### Flow 5: Employee Onboarding to Offboarding Lifecycle

```mermaid
flowchart TD
    subgraph Onboarding ["1. Onboarding Phase"]
        A["Create Employee Record (Manual or Bulk CSV)"] --> B["Supabase Auth Invite Dispatched (Status: Pending)"]
        B --> C["First User Sign-In -> Password Set -> Status: Active"]
        C --> D["Onboarding Checklist & Probation Review Sweep"]
    end

    subgraph Operational ["2. Active Service"]
        D --> E["Daily Check-Ins, Shift Work, Leave Claims, Monthly Payslips"]
    end

    subgraph Offboarding ["3. Separation & F&F Settlement"]
        E --> F["Resignation / Exit Initiated (Status: notice_period)"]
        F --> G["LWD Reached -> Attendance Check-In Frozen (Status: clearance_pending)"]
        G --> H["Departmental Clearances: IT Assets, Finance, Badges, KT"]
        H --> I["Draft F&F Settlement: Prorated Pay + PL Encashment + Gratuity - Recoveries"]
        I --> J["F&F Settled & Locked -> Account Transitioned to Alumni"]
        J --> K["90-Day Read-Only Alumni Vault (Payslip & Relieving Letter Access)"]
        K --> L["Alumni Window Closes -> Status: settled_and_archived"]
    end
```

---

## 5. Logical System Flow & State Machines

### 5.1 Work Session & Attendance State Machine

```mermaid
stateDiagram-v2
    [*] --> Unmarked: Start of Day (Asia/Kolkata)
    Unmarked --> OpenSession: 1-Tap Check-In
    OpenSession --> OnBreak: Start Lunch / Break
    OnBreak --> OpenSession: End Lunch / Break
    OpenSession --> ClosedSession: Normal Check-Out
    OpenSession --> AutoClosed: Nightly Auto-Checkout Sweep (if unclosed)

    Unmarked --> LockedUnmarked: Past Day Boundary Crossed
    LockedUnmarked --> ManagerAdjusted: Privileged Manager Override
    ClosedSession --> RegularizationPending: Regularization Requested
    RegularizationPending --> ClosedSession: Regularization Approved / Rejected
```

---

### 5.2 Leave Request Lifecycle State Machine

```mermaid
stateDiagram-v2
    [*] --> Applied: Employee Submits Request
    Applied --> InReview: Routed to Actionable Stage
    InReview --> InReview: Stage Approved -> Advances to Next Stage
    InReview --> InReview: Timeout Elapsed -> Auto-Approval / Escalation
    InReview --> Approved: Final Actionable Stage Approves
    InReview --> Rejected: Any Stage Rejects (With Reason)
    Applied --> Withdrawn: Employee Cancels Before Finalization
    InReview --> Approved: Skip-Level Manager Override
    InReview --> Rejected: Skip-Level Manager Rejection
    Approved --> [*]
    Rejected --> [*]
    Withdrawn --> [*]
```

---

### 5.3 Payroll Run & Payslip Lifecycle State Machine

```mermaid
stateDiagram-v2
    [*] --> Draft: Period & Scope Created (Rule Snapshot Frozen)
    Draft --> Blocked: Blocker Detected (Pending Leave / Missing Salary)
    Blocked --> Draft: Blockers Resolved or Explicitly Overridden
    Draft --> Draft: Wages Calculated / Recalculated
    Draft --> Finalized: Admin Locks Calculation (Numbers Frozen)
    Finalized --> Published: 2-Step Publish Verification Confirmed
    Published --> ImmutableLock: Database Trigger trg_protect_published_payroll Activated
    ImmutableLock --> [*]: PDFs Generated & Payslips Visible to Employees
```

---

### 5.4 Offboarding & F&F Settlement State Machine

```mermaid
stateDiagram-v2
    [*] --> Active: Employee in Active Service
    Active --> NoticePeriod: Resignation Submitted & LWD Set
    NoticePeriod --> ClearancePending: LWD Reached (Attendance Check-In Locked)
    ClearancePending --> SettlementDrafted: Departmental Clearances Completed
    SettlementDrafted --> Alumni: F&F Paid & Settled (90-Day Alumni Vault Activated)
    Alumni --> SettledAndArchived: 90-Day Window Expires via Nightly Sweep
    SettledAndArchived --> [*]
```

---

### 5.5 System Logical Data Architecture

```mermaid
erDiagram
    employees ||--o{ attendance_entries : logs
    employees ||--o{ work_sessions : records
    work_sessions ||--o{ work_breaks : contains
    employees ||--o{ leave_requests : submits
    leave_requests ||--o{ leave_request_events : audits
    attendance_codes ||--o{ approval_chains : governs
    approval_chains ||--o{ approval_chain_stages : steps
    teams ||--o{ employees : members
    teams ||--o{ manager_teams : overseen_by
    employees ||--o{ payslips : receives
    payroll_runs ||--o{ payslips : aggregates
    payroll_runs ||--o{ payroll_run_overrides : overrides
    employees ||--o{ fnf_settlements : undergoes
    fnf_settlements ||--o{ fnf_clearances : itemizes
    employees ||--o{ asset_assignments : assigned
    employees ||--o{ employee_documents : owns
    employees ||--o{ employee_tax_declarations : declares
```

---

## 6. Business Rules, Statutory Formulas & Invariants

All calculations are executed by pure, deterministic TypeScript modules located in [src/lib/payroll.ts](file:///C:/Users/HP/Projects/daily-check-in/src/lib/payroll.ts), [src/lib/attendance.ts](file:///C:/Users/HP/Projects/daily-check-in/src/lib/attendance.ts), and [src/lib/fnf.ts](file:///C:/Users/HP/Projects/daily-check-in/src/lib/fnf.ts).

### 6.1 Attendance Aggregation & Payable Days

The payroll engine computes payable days deterministically without floating-point drift:

$$\text{Scoped Days} = \max(\text{join\_date}, \text{period\_start}) \to \min(\text{exit\_date}, \text{period\_end}, \text{today}_{\text{IST}})$$

$$\text{Marked Days} = \sum \text{weightFor}(\text{code}, \text{CodeTreatmentMap}) \quad (\text{dynamically resolved via } \text{CodeTreatmentMap}, \text{defaulting to } \text{HCL} = 0.5, \text{all others} = 1.0)$$

$$\text{Unmarked Absent Days} = \max(0, \text{Scoped Days} - \text{Marked Days})$$

$$\text{Casual Excess} = \max(0, \text{Casual Leave Days} - \text{Available CL Balance})$$

$$\text{Late Arrival LOP} = \left\lfloor \frac{\text{Late Arrivals}}{\text{Rule.late\_arrivals\_per\_lop}} \right\rfloor \quad (\text{Default: } 4 \text{ lates} = 1 \text{ LOP})$$

$$\text{Total Loss of Pay (LOP)} = \text{Unmarked Absent Days} + \text{Casual Excess} + \text{Late Arrival LOP}$$

$$\text{Payable Days} = \max\left(0, (\text{Present} + \text{Paid Holiday} + \text{Week Off} + \text{On Duty/WFH} + \text{Comp Off}) - \text{Total LOP}\right)$$

> [!NOTE]
> Attendance code weights are evaluated dynamically through `weightFor(shortCode, CodeTreatmentMap)`. When a treatment map specifies a custom weight for an attendance code, the dynamic weight is applied; otherwise, it falls back to canonical defaults (`HCL` = 0.5, all other codes = 1.0).

---

### 6.2 Indian Statutory Deductions (PF, ESI, PT, TDS)

#### Gross Pay & Basic Wage Statutory Floor

In compliance with the Indian Code on Wages statutory mandate requiring Basic Wage to constitute at least 50% of total remuneration:

$$\text{Gross Pay} = \left( \frac{\text{Base Salary}}{\text{Standard Days (30)}} \right) \times \text{Payable Days}$$

$$\text{Basic Wage} = \text{Gross Pay} \times \left( \frac{\text{Rule.basic\_percentage (50\%)}}{100} \right)$$

#### Employee Provident Fund (EPF)

Under the Employees' Provident Funds and Miscellaneous Provisions Act 1952:

$$ \text{PF} =
\begin{cases}
0 & \text{if } \text{is\_pf\_eligible} = \text{false} \\
12\% \times \min(\text{Basic Wage}, \text{₹15,000}) & \text{if } \text{pf\_capped} = \text{true (₹1,800/mo cap)} \\
12\% \times \text{Basic Wage} & \text{if } \text{pf\_capped} = \text{false (Enterprise Uncapped)}
\end{cases}$$

#### Employee State Insurance (ESIC)
Under the Employees' State Insurance Act 1948:

$$\text{ESI} =
\begin{cases}
0.75\% \times \text{Gross Pay} & \text{if } \text{is\_esi\_eligible} = \text{true and Gross Pay} \le \text{₹21,000/month} \\
0 & \text{otherwise (Statutorily Exempt)}
\end{cases}$$

#### Professional Tax (PT)
State-level labor deduction parameterized in `salary_rules` (Karnataka standard):

$$\text{PT} =
\begin{cases}
\text{Rule.pt\_amount (₹200)} & \text{if Gross Pay} \ge \text{Rule.pt\_threshold\_gross (₹15,000)} \\
0 & \text{otherwise}
\end{cases}$$

#### Net Disbursement
$$\text{Total Deductions} = \text{PF} + \text{ESI} + \text{PT} + \text{TDS} + \text{Custom / Other Deductions}$$

$$\text{Net Pay} = \text{Gross Pay} - \text{Total Deductions}$$

---

### 6.3 Leave Accrual & Rollover Engine

- **Monthly Accrual**: On the 1st of each calendar month, `leave-accrual` cron credits $\frac{\text{Annual Quota}}{12}$ days into `leave_balances`.
- **Year-End Rollover (December 31)**:
  $$\text{Closing Balance} = \text{Carried Forward} + \text{Accrued} - \text{Used}$$
  $$\text{Next Year Carried Forward} = \min(\text{Closing Balance}, \text{Rule.max\_carry\_forward})$$
  Surplus leave above the cap permanently lapses; accrued and used counters reset to zero.

---

### 6.4 Full & Final Settlement (Gratuity & Encashment)

#### Statutory Gratuity
Under Section 4(2) of the Payment of Gratuity Act 1972:

$$\text{Gratuity} =
\begin{cases}
\min\left( \frac{15}{26} \times \text{Last Drawn Basic} \times \text{Completed Service Years}, \text{₹20,00,000} \right) & \text{if Tenure} \ge 5.0 \text{ Years} \\
0 & \text{if Tenure} < 5.0 \text{ Years}
\end{cases}$$

#### Leave Encashment
$$\text{Encashment Rate Per Day} = \frac{\text{Last Drawn Basic Wage}}{30}$$

$$\text{Leave Encashment Payout} = \max(0, \text{Unavailed PL Balance}) \times \text{Encashment Rate Per Day}$$

#### Notice Period Shortfall Recovery
$$\text{Notice Deficit Days} = \max(0, \text{Required Notice Days} - \text{Served Notice Days})$$

$$\text{Notice Recovery Amount} = \left( \frac{\text{Monthly Base Salary}}{30} \right) \times \text{Notice Deficit Days}$$

---

## 7. Key Architecture Invariants & Audit Checklist

1. **Deterministic Numbers**: No currency conversion volatility; operational currency is anchored exclusively to Indian Rupee (`INR`, `₹`) with `en-IN` locale formatting.
2. **Post-Publish Immutability Lock**: The moment a payroll run transitions to `published`, triggers `trg_protect_published_payroll` and `trg_protect_published_payslips` reject any database `UPDATE` or `DELETE` statements.
3. **Column-Level Revocation**: The `base_salary` column on table `employees` is revoked from public and authenticated roles; client-side direct SELECT returns NULL or throws, preventing peer compensation discovery.
4. **Alumni Sandbox Isolation**: Departed employees in `alumni` status are physically locked out of attendance, leave application, directory searching, and approval routes by PostgreSQL RLS.
5. **No Deadlock Routing**: Approval chains guarantee fallback to HR Admin whenever intermediate approvers are missing or unassigned.
$$
