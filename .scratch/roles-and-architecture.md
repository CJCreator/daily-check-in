Here is the architectural and operational blueprint of the application, covering all 12 modules, their database entities, logical/backend rules, functional user journeys, and how every part interconnects.

---

System Architecture & Interconnection Map

```text
+----------------------------------------------------------------------------------------------------+
|                                 1. IDENTITY, AUTH & ACCESS CONTROL                                 |
|                       (Supabase Auth + user_roles + Row-Level Security)                             |
+----------------------------------------------------------------------------------------------------+
                                                  |
                 +--------------------------------+--------------------------------+
                 |                                                                 |
                 v                                                                 v
+---------------------------------+                             +------------------------------------+
| 2. EMPLOYEE DIRECTORY & ORG     |                             | 3. WORKCLOCK & DAILY TIME TRACKING |
| - employees, teams              |                             | - work_sessions, work_breaks       |
| - Profiles, managers, lead refs |                             | - Shift window, hourly sweep cron  |
+---------------------------------+                             +------------------------------------+
       |                     |                                                     |
       |                     +---------------------+                               |
       v                                           v                               v
+-------------------------------+       +------------------------------------+     |
| 6. HOLIDAYS & CALENDAR        |       | 4. ATTENDANCE ENGINE & MARKING     |<----+ (punch events link)
| - holidays (Mandatory/Opt)    |       | - attendance_entries               |
| - Optional holiday claims     |       | - attendance_codes (weights, flags)|
+-------------------------------+       +------------------------------------+
       |                                           |
       +--------------------+                      | (feeds attendance matrix)
                            |                      v
                            v           +------------------------------------+
+-------------------------------+       | 5. REPORTING & BULK HR CORRECTIONS |
| 7. LEAVE MANAGEMENT & POLICIES|       | - Multi-cell matrix editor         |
| - leave_rules, leave_balances |       | - Locked cell overrides & audits   |
+-------------------------------+       +------------------------------------+
       |                                                   |
       v                                                   |
+------------------------------------+                     |
| 8. MULTI-STAGE APPROVAL WORKFLOWS  |                     |
| - approval_chains, stages          |                     |
| - Team Lead / Manager / Skip-level |                     |
+------------------------------------+                     |
       |                                                   |
       | (approved leave dates generate attendance codes)  |
       +-------------------------+                         |
                                 v                         v
       +-------------------------------------------------------------------+
       |                 9. PAYROLL PROCESSING ENGINE                      |
       | - salary_rules (base splits, PF/ESI/PT, LOP day divisor)         |
       | - payroll_runs (draft -> finalized -> published)                  |
       | - payslips (itemized earnings, statutory & manual deductions)     |
       | - Pay period overlap guards (prevent_payroll_run_scope_overlap)   |
       +-------------------------------------------------------------------+
                                         |
                                         v
       +-------------------------------------------------------------------+
       |              10. FULL & FINAL (F&F) & CLEARANCES                  |
       | - fnf_settlements (gratuity >= 5.0y, encashment, notice recovery) |
       | - Department clearance checklists -> Settled & Archived status    |
       +-------------------------------------------------------------------+
                                         |
                                         v
       +-------------------------------------------------------------------+
       |                       11. ALUMNI VAULT                            |
       | - Post-exit 90-day portal: download payslips, Form 16, F&F letter |
       | - Read-only isolation; all write/marking routes locked            |
       +-------------------------------------------------------------------+
                                         |
       +---------------------------------+---------------------------------+
       |                                                                   |
       v                                                                   v
+------------------------------------+                     +------------------------------------+
| 12. AUDIT LOGGING & COMPLIANCE     |                     | 13. BACKGROUND JOBS & CRON         |
| - audit_logs (PII views, salary    |                     | - pg_cron hourly session sweeps    |
|   revisions, skip-level overrides) |                     | - Monthly leave balance accruals   |
+------------------------------------+                     +------------------------------------+
```

---

Deep Dive: Module by Module

Module 1: Identity, Authentication & Role Authorization
* Core Entities: `auth.users`, `user_roles`, `app_role` (`employee`, `team_lead`, `manager`, `hr_admin`), `profiles`.
* Logical & Security Invariants:
  * Strict separation: roles live in `public.user_roles`, never on `employees` or `profiles`, avoiding privilege escalation attacks.
  * `has_role(_user_id, _role)` is a `SECURITY DEFINER` function executing with owner privileges to prevent recursive RLS evaluation loops.
  * Deny-by-default route authorization via TanStack Router's `beforeLoad` guards in `_authenticated/route.tsx`.
  * Inactivity logout: HR Admin sessions auto-terminate after 15 minutes of inactivity; Managers after 30 minutes.
  * Settled alumni (`employment_status = 'settled_and_archived'`) are routed directly to `/alumni-vault` and barred from all operational routes.
* Functional Journey:
  * User signs in via Email/Password or Google OAuth at `/auth`. Invited employees set passwords at `/set-password`.
  * The root query (`meQuery`) resolves auth session, roles, team memberships, and skip-level approver flags into global context.
  * Navigation dynamically renders self-service tools for employees, supervisor queues for Leads/Managers, and administration consoles for HR.

---

Module 2: Employee Directory & Organizational Structure
* Core Entities: `employees`, `teams`, `team_members`.
* Logical & Security Invariants:
  * Column-level PII lockdown on `employees`: anonymous users have zero access; authenticated employees can view only public work data (name, email, designation, team, joining date); sensitive financial columns (`base_salary`, `pan`, `uan`, `esi_number`, `monthly_tds`, `bank_account_number`, `bank_ifsc`) are accessible strictly to HR admins via dedicated server functions that write to `audit_logs`.
  * Team lead integrity trigger (`trg_enforce_team_lead_hr_only`): only HR admins can assign team leads, and a team lead must hold the `team_lead` role in `user_roles`.
* Functional Journey:
  * HR accesses `/employees` to view directory cards or table view, filter by department/team, and search.
  * Adding an employee: single modal or bulk CSV onboarding. Supports personal details, designation, department, team lead, manager, joining date, and salary structure.
  * Editing an employee: updating base salary requires HR confirmation and logs a salary revision audit record.

---

Module 3: WorkClock & Daily Time Tracking
* Core Entities: `work_sessions`, `work_breaks`, `work_shift_settings`.
* Logical & Security Invariants:
  * Default shift configuration: 09:30 to 18:30 (IST). Maximum daily working hours capped at 10.0 hours.
  * Check-out calculations: `net_work_minutes = (check_out_at - check_in_at) - sum(work_breaks.duration_minutes)`.
  * Auto-checkout cron: pg_cron sweeps open sessions hourly; sessions exceeding shift end or the 10-hour cap are automatically closed with `auto_closed = true`.
* Functional Journey:
  * Employee sees the WorkClock widget on `/home` or `/mark`.
  * Punch in: selects "Office" or "Remote". Timer starts with active seconds counter and break controls.
  * Start Break / Resume: logs lunch or short pauses into `work_breaks`.
  * Punch out: displays total working minutes, break minutes, and net shift completion percentage.
  * Timesheet view (`/work-hours`): HR and Managers audit daily check-in/out times, break durations, and auto-checkout flags.

---

Module 4: Attendance Engine & Self-Service Marking
* Core Entities: `attendance_entries`, `attendance_codes`.
* Logical & Security Invariants:
  * Self-punchable restriction (`trg_enforce_attendance_self_punchable`): employees can only self-mark codes flagged `self_punchable = true` (e.g., `P` = Present, `WFH` = Work From Home). Codes requiring approval (e.g., `CL` = Casual Leave, `SL` = Sick Leave, `OD` = On Duty) cannot be directly inserted by employees and must originate via approved leave requests.
  * Immutability lock: attendance entries falling inside a finalized or published `payroll_run` are locked at the database level against update or deletion.
  * Day weights: codes carry weights (Full Day = 1.0, Half Day = 0.5) and payroll treatments (`present`, `paid_leave`, `unpaid_loss_of_pay`, `holiday`, `week_off`).
* Functional Journey:
  * Employee opens `/mark` to see the monthly calendar grid.
  * Clicking an unlocked past or present date lets them mark allowed statuses (`P`, `WFH`).
  * System alerts the user if a day is already locked by payroll or represents an official holiday.

---

Module 5: Attendance Reporting & Bulk HR Operations
* Core Entities: `attendance_entries`, `employees`, `teams`, `attendance_codes`.
* Logical & Security Invariants:
  * Multi-cell override capability: HR admins can select multiple dates for multiple employees simultaneously.
  * Manual override audit marker: cell modifications store `created_by` and flag `is_manual_override = true`, displaying a visual corner indicator on the report grid.
  * PostgREST 1,000-row safeguard: bulk queries paginate through `fetchAll()` to prevent matrix truncation when loading large teams.
* Functional Journey:
  * HR opens `/report`, filtering by team and month.
  * Grid displays all employees as rows and days 1–31 as columns with summary totals (Present, Leave, LOP, Week Offs).
  * Bulk Edit Mode: HR selects individual cells, entire date columns, or employee rows, picks a status, and applies changes with atomic server updates.

---

Module 6: Company Holidays & Optional Holiday Claims
* Core Entities: `holidays`, `optional_holiday_claims`.
* Logical & Security Invariants:
  * Types: Mandatory Holidays (applied company-wide) and Optional/Restricted Holidays (drawn from an annual quota).
  * Annual optional holiday limit: verified server-side against `leave_rules.annual_quota` (default 2/year).
  * Calendar synchronization: mandatory holidays automatically populate attendance views with treatment `holiday`.
* Functional Journey:
  * HR configures annual holidays at `/holidays` (Title, Date, Mandatory/Optional).
  * Employees view upcoming holidays and click "Claim Optional Holiday" for applicable festival dates.
  * Approved optional claims lock the date as an authorized holiday on their calendar.

---

Module 7: Leave Management & Policy Engine
* Core Entities: `leave_rules`, `leave_balances`, `leave_requests`.
* Logical & Security Invariants:
  * Composite leave ledger: `leave_balances` tracks quotas per `(employee_id, code_id, year)`.
  * Sandwich Rule Prevention: working-day filtering checks scheduled employee week-offs and company holidays; intervening non-working days are not docked as leave unless explicitly configured.
  * Pre-payroll lock check: leave requests overlapping finalized/published payroll periods are rejected with explicit conflict details.
* Functional Journey:
  * Employee opens `/my-requests` -> "Apply Leave".
  * Selects Leave Type (`CL`, `SL`, `PL`), start/end dates, and half-day/full-day toggle.
  * System calculates net working days (excluding week-offs/holidays) and verifies balance sufficiency.
  * Submitting creates a `leave_request` in `applied` state and notifies the Stage 1 approver.

---

Module 8: Multi-Stage Approvals & Supervision
* Core Entities: `approval_chains`, `approval_chain_stages`, `leave_requests`.
* Logical & Security Invariants:
  * Chain structure: Stage 1 (Team Lead) -> Stage 2 (Department Manager).
  * Automatic Stage Skipping: if an approver is inactive, the position is vacant, or the requester is themselves the Team Lead, the workflow skips directly to the next stage.
  * Skip-Level Override: authorized higher-level managers can approve or reject out of sequence; the action is written to `audit_logs` with event type `skip_level_override`.
  * Post-approval execution: when the final stage approves, the system automatically writes corresponding `attendance_entries` and decrements `leave_balances`.
* Functional Journey:
  * Team Leads and Managers open `/approvals`.
  * Inbox displays pending leave requests, team member details, requested dates, net days, and employee comments.
  * Approver clicks "Approve" (with optional note) or "Reject" (mandatory reason required).
  * Real-time status updates reflect immediately in the employee's `/my-requests` view.

---

Module 9: Payroll Processing & Calculation Engine
* Core Entities: `salary_rules`, `payroll_runs`, `payslips`.
* Logical & Security Invariants:
  * Multi-tier overlap prevention:
    * `prevent_payroll_run_scope_overlap`: PostgreSQL exclusion constraint prevents two runs from covering the same team/org for overlapping dates.
    * `prevent_payslip_period_overlap`: prevents issuing two payslips to the same employee for overlapping dates.
  * Proration logic: full calendar months (28–31 days) pay 100% of base salary; proration applies only to mid-month joiners, mid-month leavers, and unpaid Loss of Pay (LOP) days.
  * Statutory formulas:
    * Basic Wage: configured split percentage (default 50% of base).
    * Employee PF: 12% of basic wage (subject to statutory wage cap).
    * Employee ESI: 0.75% of gross wage (for gross <= ₹21,000/month).
    * Professional Tax (PT): ₹200/month standard.
    * Loss of Pay (LOP): `(Unpaid Days / Month Day Divisor) * Base Salary`.
  * Run Lifecycle: `draft` -> `finalized` (locks numbers & inputs) -> `published` (distributes payslips to employees).
* Functional Journey:
  * HR navigates to `/payroll-runs` -> "New Payroll Run".
  * Selects period (Month, Year) and scope (Company-wide or specific Team).
  * System validates absence of period overlaps, builds `rule_snapshot`, calculates attendance weights, computes deductions, and populates draft payslips.
  * HR reviews summary KPIs (Total Gross, Statutory Deductions, Net Payout, LOP counts).
  * HR can edit individual payslip deductions (PF, ESI, manual adjustments).
  * Clicking "Finalize" freezes inputs (`input_hash`). Clicking "Publish" makes payslips visible in employee self-service.
  * HR downloads the consolidated Excel Payroll Register.

---

Module 10: Separation, Full & Final (F&F) Settlement & Clearance
* Core Entities: `fnf_settlements`, `clearance_checklists`, `employees`.
* Logical & Security Invariants:
  * Separation lifecycle: `active` -> `notice_period` -> `clearance_pending` -> `settled_and_archived`.
  * Gratuity qualification: statutory gate requires `>= 5.0` completed years of service (`tenure_days / 365.25 >= 5.0`). Rounded up only in the formula multiplier: `(15 * last_drawn_basic * completed_years) / 26`.
  * Exit-month proration coordination: F&F checks whether an exit-month payslip was already published. If so, prorated salary is set to ₹0 to prevent double payment.
  * Leave encashment: unutilized leave balances are converted to monetary compensation based on per-day basic pay.
  * Notice recovery: unserved notice period days are deducted from final payout.
* Functional Journey:
  * HR initiates separation on `/employees` or `/fnf` by setting resignation/last working date.
  * Department clearance tasks are assigned (IT hardware handover, Finance advances, HR exit interview).
  * Once clearances are signed off, HR runs F&F calculation to generate the settlement statement.
  * HR marks settlement as "Settled", which updates employee status to `settled_and_archived`.

---

Module 11: Alumni Vault
* Core Entities: `employees`, `payslips`, `fnf_settlements`.
* Logical & Security Invariants:
  * Strict isolation: settled alumni are redirected away from all operational routes (`/home`, `/mark`, `/approvals`, `/report`) directly to `/alumni-vault`.
  * 90-day access window: access to the portal is valid for 90 days post-settlement date.
  * Read-only storage policies: alumni can download their historical payslips, F&F final statement, and service experience letter.
* Functional Journey:
  * Ex-employee logs in with their existing credentials.
  * Landing view displays their employment summary (Tenure, Final Designation, Exit Date).
  * Grid allows one-click PDF downloads of all historical monthly payslips and the formal Settlement Certificate.

---

Module 12: Audit Logging, Background Cron & Compliance
* Core Entities: `audit_logs`, `cron_job_runs`, `pg_cron`.
* Logical & Security Invariants:
  * Immutable event stream: `audit_logs` records actors, actions, targets, old values, new values, and IP/user agents.
  * Monitored actions: sensitive PII reads (bank/PAN), salary increments, skip-level overrides, manual attendance matrix modifications, and payroll finalization.
  * Hourly Work Session Sweep: pg_cron executes hourly to auto-checkout unclosed sessions and deduct excessive breaks.
  * Monthly Accrual Sweep: runs on the 1st of every month to credit monthly leave quotas into `leave_balances`.
* Functional Journey:
  * HR Admins access `/settings/audit-logs` to inspect chronological operational changes with filterable event types.
  * Automated background jobs run silently; any failed executions log into `cron_job_runs` for administrative diagnostic review.

---

End-to-End Cross-Module Data Flow

```text
[Employee / Shift]
       |
       | 1. Employee punches in/out on WorkClock (Module 3)
       v
[Work Sessions & Breaks]
       |
       | 2. Approved presence logs 'P' attendance entry (Module 4)
       v
[Leave Application]
       |
       | 3. Employee applies for Leave (Module 7)
       v
[Multi-Stage Approvals]
       |
       | 4. Team Lead & Manager approve in sequence (Module 8)
       |    - Deducts quota from composite leave_balances (Module 7)
       |    - Writes 'CL' / 'SL' attendance entry (Module 4)
       v
[Attendance Reporting]
       |
       | 5. HR inspects & resolves anomalies in Report Matrix (Module 5)
       v
[Payroll Run Execution]
       |
       | 6. HR creates monthly Payroll Run (Module 9)
       |    - Validates no period overlaps via database constraints
       |    - Pulls attendance weights & LOP counts (Modules 4 & 5)
       |    - Applies Salary Rules & Statutory PF/ESI/PT formulas
       |    - Locks attendance entries in period
       |    - Distributes published payslips to Employee Portal
       v
[Employee Resignation / Exit]
       |
       | 7. Employee enters Notice Period (Module 10)
       |    - Department clearances tracked & completed
       |    - F&F calculates gratuity (>=5y), leave encashment & notice shortfall
       |    - Verifies exit-month payroll to avoid double-pay
       v
[Settlement & Archival]
       |
       | 8. Status shifts to 'settled_and_archived' (Module 10)
       v
[Alumni Portal]
       |
       | 9. Employee accesses 90-day Alumni Vault for payslips & letters (Module 11)
```

---

Summary Checklist of System Strengths & Pending Areas

| Area | Production Ready & Verified | Current Pending Gaps |
|---|---|---|
| Auth & Security | Supabase Auth, `user_roles`, `SECURITY DEFINER` RLS, deny-by-default route gates. | Inactivity timer modal before hard sign-out. |
| Attendance & Punch | `self_punchable` DB trigger, day weights, 10h daily shift cap. | Unifying punch mutations across components into one server function. |
| Leaves & Approvals | Multi-stage chain, skip-level override audit, working-day filtering. | Per-code composite ledger deduction wiring (`recordLeaveUsage`). |
| Payroll Processing | Overlap prevention constraints, calendar proration, statutory PF/ESI/PT, LOP deductions. | Bank export generation (IFSC/Account columns) and leave balance snapshot freeze. |
| Offboarding | 5.0-year completed gratuity gate, F&F payslip deduplication, clearances. | 90-day alumni hard cut-off route gate. |

