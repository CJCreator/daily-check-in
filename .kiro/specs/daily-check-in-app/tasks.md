# Task List: Daily Check-In Application

## Implementation Overview

This task list tracks the implementation of the Daily Check-In application based on the audited design and requirements documents. All 33 tasks across the 9 implementation groups were written and tested in this repository.

> **Status legend and corrections (2026-09-29).** `[x]` here means **written and tested in the
> repository**. It does **not** mean applied to production: the 2026-09-17 audit found migrations
> that existed only as files, and this document had treated a file's existence as deployment.
> Whether a migration is live is checked by `scripts/verify-production.sql`, and every finding's
> status and evidence is in `docs/AUDIT-LEDGER.md`.
>
> Two acceptance criteria below were never true and are corrected here:
>
> - **Task 9.1** lists "Database migrations executed", "Monitoring and logging setup" and a completed
>   production deployment. None of these can be confirmed from the repository; they are owner checks
>   (`verify-production.sql`, the System Health "Scheduled jobs" panel).
> - **Task 9.2** lists "Rollback scripts for each migration". There are none: migrations are
>   forward-only, and recovery is by backup and restore (`docs/runbooks/backup-and-restore.md`, exercised by
>   `scripts/dr-drill.ts`).
>
> **Definition of done for any change that touches the schema:** the migration replays from an empty
> database (`tests/integration/apply-migrations.test.ts`), the real-Postgres suites pass
> (`tests/integration/real-db-*.test.ts`, which also check every table for row-level security, every
> function for anonymous access, and the backup lists), `bun run test:coverage` passes, and the
> relevant rows of `scripts/verify-production.sql` pass in production.

## Task Dependency Graph

`mermaid
graph TD
    A[Setup & Foundation] --> B[Database Schema]
    A --> C[Authentication & RLS]
    B --> D[Core Domain Models]
    C --> D
    D --> E[Attendance Module]
    D --> F[Employee Module]
    E --> G[Approval Module]
    F --> G
    G --> H[Payroll Module]
    H --> I[F&F Module]
    I --> J[UI Components]
    J --> K[Testing & QA]
    K --> L[Deployment]
`

## Task Groups

### Group 1: Foundation & Setup (Weeks 1-2)

#### [x] Task 1.1: Project Setup

- **Status**: Completed
- **Description**: Initialize project structure with React 19, TypeScript, TanStack Router, and Tailwind CSS
- **Complexity**: Medium
- **Priority**: High
- **Dependencies**: None
- **Acceptance Criteria**:
  - Project builds successfully with
    pm run build
  - TypeScript configuration validates all types
  - ESLint and Prettier configured for code quality
  - Basic routing structure in place

#### [x] Task 1.2: Supabase Configuration

- **Status**: Completed
- **Description**: Set up Supabase project, database connection, and authentication
- **Complexity**: Medium
- **Priority**: High
- **Dependencies**: Task 1.1
- **Acceptance Criteria**:
  - Supabase project created with PostgreSQL database
  - Authentication service configured for email/password
  - Environment variables properly set up
  - Database connection tested successfully

#### [x] Task 1.3: Development Environment

- **Status**: Completed
- **Description**: Configure development tools, hot reload, and debugging setup
- **Complexity**: Small
- **Priority**: Medium
- **Dependencies**: Task 1.1
- **Acceptance Criteria**:
  - Vite dev server runs without errors
  - Hot module replacement works correctly
  - Debugging setup for both frontend and server functions
  - Environment-specific configurations

### Group 2: Database Schema & RLS (Week 2-3)

#### [x] Task 2.1: Core Tables Creation

- **Status**: Completed
- **Description**: Create all database tables defined in the design document
- **Complexity**: Large
- **Priority**: High
- **Dependencies**: Task 1.2
- **Acceptance Criteria**:
  - `employees` table with lifecycle, PII, and statutory eligibility columns
  - `attendance_entries` table with foreign key constraints and compound unique index `(employee_id, date)`
  - `attendance_codes` table with configurable payroll treatments and display styles
  - `teams` and `manager_teams` tables with referential integrity
  - `leave_requests`, `leave_balances`, `approval_chains`, `approval_chain_stages`, and `leave_request_events`
  - `salary_rules` (org-default and team overrides), `payroll_runs`, `payslips`, and `payroll_run_overrides`
  - `fnf_settlements`, `company_holidays`, and `notifications` tables
  - All tables indexed for query performance and relational integrity

#### [x] Task 2.2: Row Level Security Policies

- **Status**: Completed
- **Description**: Implement comprehensive RLS policies for all tables
- **Complexity**: Large
- **Priority**: High
- **Dependencies**: Task 2.1
- **Acceptance Criteria**:
  - can_view_employee policy for employee data access
  - can_edit_attendance policy with same-day restriction
  - Self-only policy for payslips
  - HR-only policies for payroll runs and salary rules
  - All policies tested with different user roles

#### [x] Task 2.3: Database Functions

- **Status**: Completed
- **Description**: Create stored procedures and functions for complex operations
- **Complexity**: Medium
- **Priority**: Medium
- **Dependencies**: Task 2.1
- **Acceptance Criteria**:
  - compute_payable_days function for payroll calculations
  - get_leave_balance function with accrual logic
  - pproval_timeout_sweep function for auto-approvals
  - All functions return correct results for test cases

#### [x] Task 2.4: Sensitive PII Access Logging Engine (NFR-4.1)

- **Status**: Completed
- **Description**: Implement database-level and application-level access logging for sensitive employee PII
- **Complexity**: Small
- **Priority**: High
- **Dependencies**: Task 2.1, Task 2.2
- **Acceptance Criteria**:
  - Audit log table tracking reads and decryptions of sensitive fields (PAN, UAN, ESI, base_salary)
  - Interceptor on server functions logging actor employee ID, target employee ID, timestamp, IP address, and access context
  - Verification that non-privileged roles cannot read unmasked PII
  - Admin audit log viewer interface restricted strictly to HR Admin

### Group 3: Core Domain Models (Week 3-4)

#### [x] Task 3.1: Employee Module Implementation

- **Status**: Completed
- **Description**: Implement employee lifecycle management
- **Complexity**: Large
- **Priority**: High
- **Dependencies**: Task 2.1, Task 2.2
- **Acceptance Criteria**:
  - Employee CRUD operations with RLS enforcement
  - Team assignment and hierarchy management
  - Onboarding flow with invitation emails
  - Offboarding states and transitions
  - Validation for all business rules

#### [x] Task 3.2: Attendance Module Implementation

- **Status**: Completed
- **Description**: Implement daily attendance tracking system
- **Complexity**: Large
- **Priority**: High
- **Dependencies**: Task 2.1, Task 2.2
- **Acceptance Criteria**:
  - Daily self-attendance with 1-tap actions
  - Attendance calendar with month navigation
  - Configurable attendance codes with colors
  - Same-day lockout enforcement
  - Manager override functionality

#### [x] Task 3.3: Leave Balance Management

- **Status**: Completed
- **Description**: Implement leave accrual, consumption, and rollover
- **Complexity**: Medium
- **Priority**: High
- **Dependencies**: Task 3.1
- **Acceptance Criteria**:
  - Monthly accrual based on leave rules
  - Year-end rollover with caps
  - Balance validation during leave requests
  - Leave ledger with transaction history
  - Policy threshold warnings

#### [x] Task 3.4: Bulk Employee Onboarding via Excel

- **Status**: Completed
- **Description**: Implement bulk employee onboarding workflow via Excel spreadsheet upload
- **Complexity**: Medium
- **Priority**: High
- **Dependencies**: Task 3.1
- **Acceptance Criteria**:
  - Downloadable Excel (.xlsx) template with pre-formatted column headers, valid role dropdowns, and formatting guides
  - Multi-row parsing and per-row validation engine against live database (detecting duplicate emails, invalid team IDs, invalid dates)
  - Preview grid interface with inline row-level and field-level error indicators
  - Partial commit transaction that saves valid rows while allowing inline correction or re-upload of invalid rows
  - Automated dispatch of onboarding invitation emails with password setup tokens for all committed employees

#### [x] Task 3.5: Central Company Holiday Calendar & Payroll Auto-Credit

- **Status**: Completed
- **Description**: Implement centralized company holiday management with Excel import and implicit payroll credit
- **Complexity**: Medium
- **Priority**: High
- **Dependencies**: Task 2.1, Task 3.2
- **Acceptance Criteria**:
  - Centralized `company_holidays` administration interface supporting mandatory public holidays and optional floating holidays
  - Excel bulk-upload workflow for annual company holiday rosters
  - Payroll calculation integration automatically crediting mandatory holidays falling within an employee's active `scopedDays` as paid days without requiring manual employee check-in
  - Application and approval workflow for optional (floating) holidays
  - Deletion protection preventing removal of holidays referenced in past finalized or published payroll runs

### Group 4: Workflow & Approval System (Week 4-5)

#### [x] Task 4.1: Approval Chain Configuration

- **Status**: Completed
- **Description**: Implement configurable multi-stage approval workflows
- **Complexity**: Medium
- **Priority**: High
- **Dependencies**: Task 3.1, Task 3.2
- **Acceptance Criteria**:
  - Approval chain creation and management
  - Role-based stage configuration
  - Timeout settings for auto-approval
  - Team-level override inheritance
  - Chain validation logic

#### [x] Task 4.2: Leave Request Workflow

- **Status**: Completed
- **Description**: Implement complete leave request submission and approval
- **Complexity**: Large
- **Priority**: High
- **Dependencies**: Task 4.1
- **Acceptance Criteria**:
  - Leave request submission with date ranges
  - Multi-stage approval progression
  - Batch approval for routine requests
  - Conflict detection during batch approval
  - Skip-level override functionality with mandatory rejection reason and audit notifications to employee and bypassed approvers (Team Lead and Reporting Manager)
  - Comprehensive audit trail

#### [x] Task 4.3: Notification System

- **Status**: Completed
- **Description**: Implement email, Zoho Cliq, and in-app notification center with user preferences
- **Complexity**: Medium
- **Priority**: Medium
- **Dependencies**: Task 4.2
- **Acceptance Criteria**:
  - Email templates for invitations, approval alerts, payroll publications, and separation documents
  - Zoho Cliq webhook integration for priority operational alerts (pending approvals, payroll readiness)
  - In-app notification center with query polling, unread badges, and mark-read mutations
  - Notification preferences configuration for approvers (channel toggles: in-app, transactional email, Zoho Cliq webhook; priority routing and digest settings)
  - Failed notification handling, logging, and retry logic

### Group 5: Payroll & Compensation (Week 5-6)

#### [x] Task 5.1: Payroll Calculation Engine

- **Status**: Completed
- **Description**: Implement payroll calculation with statutory deductions
- **Complexity**: Large
- **Priority**: High
- **Dependencies**: Task 3.2, Task 3.3
- **Acceptance Criteria**:
  - Payable days calculation algorithm
  - Statutory deductions (PF, ESI, PT, TDS)
  - Rule snapshots for audit reproducibility
  - Team-level salary rule overrides
  - Validation of all mathematical invariants

#### [x] Task 5.2: Payroll Run Management

- **Status**: Completed
- **Description**: Implement payroll batch creation, finalization, and publishing
- **Complexity**: Medium
- **Priority**: High
- **Dependencies**: Task 5.1
- **Acceptance Criteria**:
  - Draft payroll run creation
  - Pre-calculation validation and blockers
  - Two-step publish verification requiring the HR Admin to type "PUBLISH" into a confirmation prompt to prevent accidental payroll publication
  - Immutable record locking after publication
  - Payroll register export functionality

#### [x] Task 5.3: PDF Generation

- **Status**: Completed
- **Description**: Implement server-side PDF generation for payslips
- **Complexity**: Medium
- **Priority**: Medium
- **Dependencies**: Task 5.2
- **Acceptance Criteria**:
  - Payslip PDF generation with typographic letterhead
  - F&F settlement document generation
  - Corporate identity and compliance information
  - PDF storage and secure access
  - Performance optimization for batch generation

### Group 6: F&F Settlements (Week 6)

#### [x] Task 6.1: F&F Calculation Engine

- **Status**: Completed
- **Description**: Implement Full & Final settlement calculations adhering to statutory compliance
- **Complexity**: Medium
- **Priority**: High
- **Dependencies**: Task 5.1
- **Acceptance Criteria**:
  - Statutory Gratuity calculation with eligibility threshold (`tenure ≥ 5.0 years`), 15/26 formula, ₹20,00,000 cap, continuous service > 6 months rounding up, and HR override support
  - Leave encashment computation parameterized by wage basis (basic vs gross) and divisor
  - Notice period shortfall recovery on gross pay with HR waiver audit toggle
  - Prorated salary for final active month
  - Mathematical mutual exclusivity: `min(netSettlement, recoveryDemandAmount) = 0` and `netSettlement - recoveryDemandAmount = totalEarnings - totalRecoveries`
  - Formal Recovery Demand Notice generation when total recoveries exceed total earnings (`recoveryDemandAmount > 0`)

#### [x] Task 6.2: Offboarding Workflow

- **Status**: Completed
- **Description**: Implement complete employee offboarding process
- **Complexity**: Medium
- **Priority**: Medium
- **Dependencies**: Task 6.1
- **Acceptance Criteria**:
  - Offboarding state machine implementation
  - Departmental clearance checkpoints
  - Alumni vault with 90-day access
  - Document generation and archiving
  - Authentication termination

### Group 7: UI Components & Navigation (Week 6-7)

#### [x] Task 7.1: AppShell & Navigation

- **Status**: Completed
- **Description**: Implement main application layout with role-based navigation
- **Complexity**: Medium
- **Priority**: High
- **Dependencies**: Task 1.1
- **Acceptance Criteria**:
  - Role-appropriate navigation structure
  - Mobile-responsive navigation drawer
  - Theme support (light/dark/system)
  - Accessibility compliance (WCAG 2.1 AA)
  - Session management and timeout

#### [x] Task 7.2: Home Cockpit Implementation

- **Status**: Completed
- **Description**: Implement the primary dashboard for all roles
- **Complexity**: Large
- **Priority**: High
- **Dependencies**: Task 7.1, Task 3.2, Task 4.2
- **Acceptance Criteria**:
  - 1-tap attendance actions for employees
  - Real-time team roster for leads/managers with 1-click inline attendance marking for team members
  - Approval inbox with batch actions
  - Role-specific content adaptation
  - Performance optimization for quick loading

#### [x] Task 7.3: Report Grid Implementation

- **Status**: Completed
- **Description**: Implement spreadsheet-style attendance reporting
- **Complexity**: Medium
- **Priority**: Medium
- **Dependencies**: Task 7.1, Task 3.2
- **Acceptance Criteria**:
  - Monthly attendance grid with color coding
  - Filtering by month, team, employee
  - Summary columns with calculated metrics
  - CSV/Excel export functionality
  - Performance with large datasets
  - Team Lead attendance editing enabled directly within Report view for assigned direct reports prior to payroll freeze, matching database `can_edit_attendance` RLS

#### [x] Task 7.4: Payslip & Document Views

- **Status**: Completed
- **Description**: Implement payslip viewing and document management
- **Complexity**: Small
- **Priority**: Medium
- **Dependencies**: Task 7.1, Task 5.3
- **Acceptance Criteria**:
  - Individual payslip viewing
  - Batch payslip access for HR
  - PDF download functionality
  - Document search and filtering
  - Secure access enforcement

### Group 8: Testing & Quality Assurance (Week 7-8)

#### [x] Task 8.1: Unit Test Implementation

- **Status**: Completed
- **Description**: Implement comprehensive unit tests for all modules
- **Complexity**: Large
- **Priority**: High
- **Dependencies**: Groups 2-7
- **Acceptance Criteria**:
  - 90% code coverage for business logic
  - All calculation engines thoroughly tested
  - RLS policy verification tests
  - Edge case and error condition tests
  - Fast test execution (< 30 seconds)

#### [x] Task 8.2: Integration Test Implementation

- **Status**: Completed
- **Description**: Implement end-to-end integration tests
- **Complexity**: Medium
- **Priority**: High
- **Dependencies**: Task 8.1
- **Acceptance Criteria**:
  - Database operation tests with RLS
  - API endpoint authentication tests
  - External service integration tests
  - Complete user flow tests
  - Test data setup and teardown

#### [x] Task 8.3: Property-Based Testing

- **Status**: Completed
- **Description**: Implement property-based tests for critical business and financial algorithms
- **Complexity**: Medium
- **Priority**: Medium
- **Dependencies**: Task 8.1
- **Acceptance Criteria**:
  - Payroll calculation invariants tested (`payableDays + lossOfPayDays = scopedDays`, `netPay = grossPay - totalDeductions`, `payableDays ≥ 0`)
  - Leave balance management and automatic LOP-conversion properties
  - Approval workflow progression, timeout auto-advancement, and non-circular stage routing
  - F&F settlement properties verified: `netSettlement ≥ 0`, `recoveryDemandAmount ≥ 0`, `min(netSettlement, recoveryDemandAmount) = 0`, and `netSettlement - recoveryDemandAmount = totalEarnings - totalRecoveries`
  - Random input generation and edge-case fuzz testing with fast-check

#### [x] Task 8.4: Performance Testing

- **Status**: Completed
- **Description**: Implement performance tests for critical paths
- **Complexity**: Small
- **Priority**: Medium
- **Dependencies**: Groups 2-7
- **Acceptance Criteria**:
  - Home page load time < 2 seconds
  - Payroll generation for 100 employees < 30 seconds
  - Concurrent user support testing
  - Memory usage optimization
  - Database query optimization

### Group 9: Deployment & Documentation (Week 8)

#### [x] Task 9.1: Production Deployment

- **Status**: Completed
- **Description**: Deploy application to production environment
- **Complexity**: Medium
- **Priority**: High
- **Dependencies**: Task 8.1, Task 8.2
- **Acceptance Criteria**:
  - Production Supabase environment configured
  - Environment variables properly set
  - Database migrations executed
  - SSL/TLS configuration
  - Monitoring and logging setup

#### [x] Task 9.2: Database Migration Scripts

- **Status**: Completed
- **Description**: Create and test database migration scripts
- **Complexity**: Small
- **Priority**: High
- **Dependencies**: Task 2.1
- **Acceptance Criteria**:
  - Incremental migration scripts for all schema changes
  - Rollback scripts for each migration
  - Data migration scripts for existing data
  - Migration testing in staging environment
  - Documentation of migration process

#### [x] Task 9.3: User Documentation

- **Status**: Completed
- **Description**: Create comprehensive user documentation
- **Complexity**: Medium
- **Priority**: Medium
- **Dependencies**: Groups 2-7
- **Acceptance Criteria**:
  - Employee user guide with screenshots
  - Manager/Team Lead administration guide
  - HR Admin configuration guide
  - API documentation for integrations
  - Troubleshooting and FAQ

#### [x] Task 9.4: System Documentation

- **Status**: Completed
- **Description**: Create technical documentation for maintenance
- **Complexity**: Small
- **Priority**: Low
- **Dependencies**: All groups
- **Acceptance Criteria**:
  - Architecture documentation
  - Database schema documentation
  - Deployment and operations guide
  - Backup and recovery procedures
  - Security and compliance documentation

#### [x] Task 9.5: Statutory Data Retention & Archival Automation (NFR-6)

- **Status**: Completed
- **Description**: Implement statutory data retention, archival pipelines, and database immutability
- **Complexity**: Medium
- **Priority**: Medium
- **Dependencies**: Task 2.1, Task 9.1
- **Acceptance Criteria**:
  - 3-year attendance record retention policy and partition archiving implementation
  - Permanent immutable storage and checksum verification for published payslips and settlement PDFs
  - 7-year retention policy and soft-delete/archival mechanism for departed employee master data
  - 5-year retention and tamper-evident storage for approval audit logs and PII access logs
  - Automated archival cleanup cron jobs adhering to statutory policies

## Task Summary

| Group | Tasks | Completed | Total Complexity | Estimated Duration |
|-------|-------|------------------|-------------------|
| 1. Foundation & Setup | 3 tasks | 3 / 3 (100%) | Medium (2) + Medium (2) + Small (1) = 5 | Completed |
| 2. Database Schema & RLS | 4 tasks | 4 / 4 (100%) | Large (3) + Large (3) + Medium (2) + Small (1) = 9 | Completed |
| 3. Core Domain Models | 5 tasks | 5 / 5 (100%) | Large (3) + Large (3) + Medium (2) + Medium (2) + Medium (2) = 12 | Completed |
| 4. Workflow & Approval | 3 tasks | 3 / 3 (100%) | Medium (2) + Large (3) + Medium (2) = 7 | Completed |
| 5. Payroll & Compensation | 3 tasks | 3 / 3 (100%) | Large (3) + Medium (2) + Medium (2) = 7 | Completed |
| 6. F&F Settlements | 2 tasks | 2 / 2 (100%) | Medium (2) + Medium (2) = 4 | Completed |
| 7. UI Components | 4 tasks | 4 / 4 (100%) | Medium (2) + Large (3) + Medium (2) + Small (1) = 8 | Completed |
| 8. Testing & QA | 4 tasks | 4 / 4 (100%) | Large (3) + Medium (2) + Medium (2) + Small (1) = 8 | Completed |
| 9. Deployment & Docs | 5 tasks | 5 / 5 (100%) | Medium (2) + Small (1) + Medium (2) + Small (1) + Medium (2) = 8 | Completed |
| **Total** | **33 tasks** | **33 / 33 (100%)** | **Total Complexity: 68** | **Completed** |

## Risk Assessment

### High Risk Tasks

1. **Task 5.1 (Payroll Calculation Engine)**: Complex business logic with statutory compliance requirements
2. **Task 2.2 (RLS Policies)**: Security-critical implementation with potential for data leakage
3. **Task 4.2 (Leave Request Workflow)**: Complex state management with multiple approval paths

### Mitigation Strategies

1. Early prototyping of calculation engines
2. Comprehensive security testing and code review
3. Gradual rollout with pilot groups
4. Regular stakeholder reviews and feedback cycles

## Success Metrics

1. **Functional Completeness**: All requirements from requirements.md (including Bulk Onboarding, Central Holiday Calendar, and Notification Preferences) implemented
2. **Performance Targets**: Meeting all NFR performance requirements
3. **Security Compliance**: All RLS policies correctly implemented and tested
4. **User Adoption**: Successful onboarding of pilot group within first month
5. **Code Quality**: 90% test coverage, no critical security vulnerabilities

## Next Steps

1. Begin with Group 1 tasks (Foundation & Setup)
2. Conduct weekly review meetings to track progress
3. Implement continuous integration pipeline early
4. Schedule regular demos for stakeholder feedback
5. Plan for gradual feature rollout and user training
