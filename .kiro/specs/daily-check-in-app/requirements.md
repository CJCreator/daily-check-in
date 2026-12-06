# Requirements Document

## Introduction

The Daily Check-In application is an enterprise-grade attendance tracking and payroll management system designed for Indian labor compliance. This document specifies the functional and non-functional requirements derived from the design document.

## Scope

The system provides comprehensive workforce management capabilities including:

- Daily attendance tracking with configurable codes
- Multi-stage approval workflows for leave requests
- Monthly payroll generation with statutory deductions
- Employee lifecycle management from onboarding to F&F settlements
- Role-based access control with comprehensive security
- Reporting and analytics for attendance and payroll data

## Glossary

- **Attendance Entry**: A daily record of an employee's presence, absence, or special working arrangement
- **Short Code**: Compact identifier representing an approved attendance status (P, WFH, CL, WO, PH, etc.)
- **Payable Days**: Count of approved days in a payroll period for which an employee is entitled to receive wages
- **Loss of Pay**: Any period or unapproved absence that directly reduces payable days
- **Approval Chain**: Multi-stage workflow for reviewing and approving leave requests
- **Payroll Run**: Monthly calculation batch for an organization or team
- **F&F Settlement**: Full & Final financial calculation for departing employees
- **RLS**: Row Level Security - database-level permission system

## Requirements

### Employee Role Requirements

#### Requirement 1: Daily Attendance Management

**User Story**: As an employee, I want to mark my daily attendance status so that my presence is recorded accurately.

**Acceptance Criteria**:

1. WHEN an employee visits the Home screen on an unmarked day, THEN the system SHALL display 1-tap instant action buttons for Present (Office) and Work From Home.
2. WHERE today is already marked, THE system SHALL display a confirmation status with the attendance code and timestamp.
3. IF an employee attempts to mark attendance for a past date, THE system SHALL prevent the action and display "Unmarked (Contact Manager)".
4. WHILE marking attendance, THE employee MAY add an optional short note.

**Validates: Design Property 1** (Payroll Calculation Consistency)

#### Requirement 2: Leave Request Submission

**User Story**: As an employee, I want to apply for leave with date ranges so that I can plan time off.

**Acceptance Criteria**:

1. WHEN an employee applies for leave, THEN the system SHALL allow selection of start and end dates.
2. WHERE the requested leave type requires approval, THE request SHALL enter the appropriate approval chain.
3. IF an employee requests leave (such as Casual Leave) in excess of their available accrued balance, THE system SHALL display an advisory warning showing the available balance and notifying the employee that excess days will automatically convert to Loss of Pay (unpaid) during payroll generation, rather than hard-blocking submission. (Special leave types like Comp-Off require verified earned credits).
4. WHILE submitting, THE employee MAY add contextual notes for approvers.

**Validates: Design Property 2** (Leave Balance Integrity)

#### Requirement 3: Payslip Access

**User Story**: As an employee, I want to view and download my payslips so that I can review my earnings and deductions.

**Acceptance Criteria**:

1. WHEN a payroll run is published, THEN the system SHALL make payslips available to affected employees.
2. WHERE an employee views their payslip, THE system SHALL display period, payable days, gross pay, deductions, and net pay.
3. IF a payslip requires correction, THE employee SHALL contact HR - self-service edits are not permitted.
4. THE system SHALL provide PDF download for all published payslips.

### Team Lead Role Requirements

#### Requirement 4: Team Attendance Oversight

**User Story**: As a team lead, I want to view my team's daily attendance status so that I can monitor coverage.

**Acceptance Criteria**:

1. WHEN a team lead views the Home cockpit, THEN the system SHALL display real-time roster showing present, WFH, on leave, and un-marked members.
2. WHERE a team member is un-marked for today, THE team lead SHALL have 1-click inline action to record attendance on their behalf.
3. IF attendance needs correction for a past date within an un-finalized payroll period, THE team lead SHALL be authorized to view, insert, and edit attendance records for direct reports in their assigned team directly from the Team Lead Report and cockpit screens until payroll generation/finalization.
4. THE system SHALL enforce that team leads can only modify attendance for direct reports in their assigned team.

#### Requirement 5: Leave Request Approval

**User Story**: As a team lead, I want to approve or reject team member leave requests so that team operations continue smoothly.

**Acceptance Criteria**:

1. WHEN a leave request enters the team lead's approval stage, THEN the system SHALL notify them via the approvals inbox.
2. WHERE multiple routine requests are pending, THE team lead SHALL be able to multi-select and batch-approve them.
3. IF team coverage conflicts are detected (multiple team members requesting same dates), THE system SHALL flag these during batch approval.
4. WHILE rejecting a request, THE team lead SHALL provide a reason for employee transparency.

**Validates: Design Property 3** (Approval Chain Progression)

### Manager Role Requirements

#### Requirement 6: Cross-Team Management

**User Story**: As a manager, I want to oversee attendance and approvals across all my managed teams so that I can ensure operational consistency.

**Acceptance Criteria**:

1. WHEN a manager views the Report screen, THEN the system SHALL display attendance data across all managed teams.
2. WHERE a team lead is unavailable or delayed, THE manager SHALL be able to step in and act on pending approvals.
3. IF attendance records need adjustment, THE manager SHALL have authority to override team lead entries prior to payroll generation.
4. THE system SHALL enforce that managers can only access teams explicitly assigned to them.

#### Requirement 7: Skip-Level Approval

**User Story**: As a skip-level manager, I want to approve or reject leave requests that bypass normal chains so that urgent requests are handled efficiently.

**Acceptance Criteria**:

1. WHEN an employee designates a skip-level override, THEN the request SHALL route directly to the skip-level manager.
2. WHERE a skip-level manager acts on a request, THE system SHALL record the override action in the audit trail.
3. IF the skip-level manager rejects a request, THE rejection SHALL be final within standard workflow (preventing re-opening by intermediate approvers). WHILE rejecting, THE skip-level manager SHALL provide a mandatory reason, and THE system SHALL make this rejection reason visible to the employee and all bypassed approvers (Team Lead and Reporting Manager) in the request history and audit notifications.
4. THE system SHALL clearly indicate skip-level overrides in the approval interface.

### HR Admin Role Requirements

#### Requirement 8: Payroll Execution

**User Story**: As an HR admin, I want to generate and publish monthly payroll runs so that employees are paid accurately and on time.

**Acceptance Criteria**:

1. WHEN creating a payroll run, THEN the system SHALL snapshot all active salary rules, statutory parameters, and configurations.
2. WHERE payroll calculation identifies issues, THE system SHALL surface items requiring attention before finalization.
3. IF publishing payroll, THE system SHALL require 2-step verification with mandatory "PUBLISH" confirmation typing.
4. THE system SHALL generate PDF payslips with typographic letterhead and statutory compliance information.

**Validates: Design Property 1** (Payroll Calculation Consistency)

#### Requirement 9: Employee Lifecycle Management

**User Story**: As an HR admin, I want to manage the complete employee lifecycle from onboarding to offboarding so that all transitions are handled properly.

**Acceptance Criteria**:

1. WHEN onboarding an individual employee, THEN the system SHALL send an invitation email with secure password setup instructions.
2. WHERE an employee resigns, THE system SHALL transition them through offboarding states (active → notice_period → clearance_pending → settlement_drafted → settled_and_archived).
3. IF calculating F&F settlement, THE system SHALL compute prorated salary, leave encashment, statutory gratuity (for tenure ≥ 5 years), and notice period shortfall recoveries.
4. THE system SHALL provide 90-day alumni vault access for departed employees to download past payslips and separation letters.
5. WHEN onboarding employees in bulk, THE system SHALL allow HR Admin to download an Excel template, upload populated employee rosters, execute per-row validation against live database records (detecting duplicate emails, missing mandatory fields, and invalid team mappings), display a preview grid with inline error diagnostics, and support partial commit of valid rows while allowing correction and re-upload of invalid rows.

**Validates: Design Property 4** (F&F Settlement Accuracy)

#### Requirement 10: System Configuration

**User Story**: As an HR admin, I want to configure attendance codes, approval chains, company holidays, notification settings, and organizational parameters so that the system adapts to our policies.

**Acceptance Criteria**:

1. WHEN defining attendance codes, THEN the system SHALL allow configuration of short code, label, display color, payroll treatment, and approval requirement flag.
2. WHERE setting up approval chains, THE admin SHALL be able to define multi-stage workflows with role-based approvers and timeout thresholds.
3. IF modifying statutory parameters (PF %, ESI threshold, PT slabs), THE changes SHALL only affect future payroll runs via rule snapshots, not historical ones.
4. THE system SHALL prevent deletion of codes and holidays that are referenced in existing attendance or payroll records.
5. WHEN managing company holidays, THE system SHALL maintain a centralized calendar supporting both mandatory public holidays and optional (floating) holidays, provide Excel bulk-import for annual schedules, and automatically credit mandatory holidays within an employee's active period as paid days during payroll generation without requiring manual employee attendance submission.
6. WHEN configuring system notifications, THE system SHALL provide management of delivery channels (in-app notification center, transactional email, and Zoho Cliq webhooks), event routing rules (pending approvals, escalations, payroll readiness, payslip release), and approver delivery preferences.

## Non-Functional Requirements

### Performance Requirements

#### NFR-1: Response Time

1. THE Home screen SHALL load within 2 seconds for authenticated users.
2. Attendance calendar navigation SHALL respond within 1 second.
3. Payroll generation for 100 employees SHALL complete within 30 seconds.
4. PDF payslip generation SHALL complete within 5 seconds per employee.

#### NFR-2: Concurrent Usage

1. THE system SHALL support 100 concurrent authenticated users.
2. Batch approval operations SHALL handle up to 50 requests in a single transaction.
3. Report generation SHALL support filtering across 12+ months of data for 1000+ employees.

### Security Requirements

#### NFR-3: Authentication & Authorization

1. THE system SHALL implement role-based access control with database-level RLS policies.
2. Session Inactivity Timeouts: HR Admin sessions SHALL automatically terminate after 30 minutes of inactivity due to sensitive compensation and PII exposure. Manager and Team Lead sessions SHALL automatically terminate after 60 minutes of inactivity. Standard Employee self-service sessions SHALL rely on standard refresh token expiration.
3. Employees SHALL be restricted from recording attendance for past dates (same-day lockout).
4. Compensation data SHALL be accessible only to HR Admin role.

#### NFR-4: Data Protection

1. Employee PAN, UAN, and ESI numbers SHALL be stored securely with database column-level masking and comprehensive access logging recording every read and decryption event (actor, timestamp, target employee, and reason).
2. Payslip PDFs SHALL contain statutory compliance information but no unnecessary PII.
3. Audit trails SHALL record all approval decisions with actor identification and timestamp.
4. Database backups SHALL be encrypted and stored securely.

### Compliance Requirements

#### NFR-5: Indian Labor Law Compliance

1. THE system SHALL calculate Provident Fund at 12% of Basic Wage, subject to ₹15,000 wage ceiling.
2. Employee State Insurance SHALL be calculated at 0.75% for employees below ₹21,000 monthly gross.
3. Gratuity SHALL be calculated using formula: (15 / 26) × basic × completed_years (for tenure ≥ 5 years, capped at statutory ₹20,00,000).
4. Professional Tax SHALL be configurable with state-wise slab rates.

#### NFR-6: Data Retention

1. Attendance records SHALL be retained for 3 years minimum as per statutory requirements.
2. Payslips SHALL be archived permanently for audit purposes.
3. Employee master data SHALL be retained for 7 years post-employment.
4. Audit logs SHALL be retained for 5 years minimum.

### Usability Requirements

#### NFR-7: Accessibility

1. THE application SHALL comply with WCAG 2.1 AA standards.
2. All interactive elements SHALL have visible focus indicators for keyboard navigation.
3. Status information SHALL be conveyed through both color and text labels.
4. THE interface SHALL support system default, light, and dark themes.

#### NFR-8: Mobile Experience

1. Employee self-service screens SHALL be optimized for mobile devices.
2. Touch targets SHALL be at least 44×44 pixels for thumb-friendly interaction.
3. THE attendance calendar SHALL be usable on smartphone screens.
4. Navigation SHALL adapt to tablet and mobile viewports.

## Technical Requirements

### Integration Requirements

#### TR-1: External Services

1. THE system SHALL integrate with Supabase for authentication and database services.
2. Email notifications SHALL be sent via configured SMTP or email service.
3. Zoho Cliq webhook integration SHALL be available for manager notifications.
4. PDF generation SHALL be server-side with typographic rendering (no image dependencies).

### Data Requirements

#### TR-2: Database Schema

1. THE database SHALL implement referential integrity with foreign key constraints.
2. Row Level Security policies SHALL enforce role-based data access.
3. Audit tables SHALL track all approval decisions and significant data changes.
4. The schema SHALL support team-level overrides with sparse inheritance from org defaults.

#### TR-3: Data Validation

1. Attendance dates SHALL be validated against operational timezone (Asia/Kolkata).
2. Salary values SHALL be validated as positive numbers within reasonable ranges.
3. Employee codes SHALL be unique within the organization.
4. Date ranges SHALL be validated (end date not before start date).

### Deployment Requirements

#### TR-4: Environment Configuration

1. THE application SHALL support environment-specific configuration (dev, staging, production).
2. Database connection strings and API keys SHALL be managed via environment variables.
3. Build process SHALL include TypeScript compilation and code validation.
4. Deployment SHALL include database migration execution.

## Constraints

### Business Constraints

1. THE system SHALL operate exclusively in Indian Rupees (INR) for statutory compliance.
2. Operational timezone SHALL be fixed as Asia/Kolkata for consistent date boundaries.
3. THE application SHALL not support multi-currency or international payroll scenarios.
4. All compliance calculations SHALL adhere to current Indian labor laws.

### Technical Constraints

1. THE frontend SHALL be built with React 19 and TypeScript.
2. Backend logic SHALL be implemented as TanStack Start server functions.
3. Database SHALL be PostgreSQL via Supabase with RLS support.
4. PDF generation SHALL be server-side without client-side dependencies.

## Assumptions

1. Internet connectivity is available for all users during working hours.
2. Employees have access to email for account setup and notifications.
3. HR administrators are trained in Indian labor law compliance requirements.
4. Organizational hierarchy follows Team Lead → Manager → HR Admin structure.
5. Payroll cycles are monthly with cut-off dates configurable by organization.

## Open Questions

Answered as of 2026-09-29, from the code as built. Anything marked **still open** needs an owner decision.

1. **Integration with existing HRMS or accounting systems?** Not integrated. Notifications can be mirrored to Zoho Cliq (ADR 0008). Payroll can produce a bank payout file and a general-ledger journal entry (migration 0051, `src/lib/payout.ts`, `src/lib/gl.ts`); these are library and schema features that the interface does not yet drive. HRIS integration was researched (`.scratch/Employee master data/`) and not built. **Still open** whether an integration is wanted.
2. **Peak concurrent users during payroll?** Not measured. `tests/perf` holds in-process micro-benchmarks of pure functions only; they measure no screen, server or database latency. **Still open**: needs a load test against a deployed environment.
3. **State-level Professional Tax variation?** `salary_rules` carries a flat `pt_amount` with a gross threshold, and a `pt_slabs` column that the payroll engine accepts (`src/lib/payroll.ts`). Statutory PT slabs per state are configuration, not built-in tables. **Still open** whether HR needs shipped state defaults.
4. **Backup and disaster recovery beyond statutory retention?** Answered: a logical export and restore (`scripts/backup-db.ts`, `scripts/restore-db.ts`) covering every table, a recovery drill (`scripts/dr-drill.ts`, last passed 2026-09-29), and the runbook `docs/runbooks/backup-and-restore.md`, which also states the assumptions (Supabase Auth must survive; Storage files are not exported). The platform's own daily backups and point-in-time recovery should stay enabled. **Still open**: the off-site destination for scheduled exports.
5. **Biometric or physical attendance devices?** No device integration. Granular punches (check in, breaks, check out) are recorded from the web interface, with correction and audit workflows (migration 0049, ADR 0027).

## Dependencies

1. Supabase service availability for authentication and database operations.
2. Email service deliverability for invitation and notification emails.
3. Browser support for modern JavaScript features (ES2020+).
4. Indian labor law regulations remain stable during implementation period.
