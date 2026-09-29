# 0021: Comprehensive Customization Governance, Scope Matrix, and Payroll Snapshot Protection

To fulfill the objective that "HR/Admin can self-serve every setting that reasonably varies by org or changes over time — no customization decision requires a developer," while preventing administrative corruption of historical payroll runs and maintaining strict least-privilege security boundaries, we decided to establish a formal two-tier customization scope matrix, expand payroll run creation-time snapshots to insulate historical records, and enforce strict HR/Admin write exclusivity across all administrative settings.

## Status

Accepted

## Context

As the administrative configuration surface expands beyond attendance codes and approval chains to include statutory rates, company profiles, payslip templates, week-off schedules, multi-code leave rules, notification templates, and display terminology aliases:

1. Some settings represent legal entity identity and national compliance standards that must be strictly uniform across the organization, while other settings reflect operational shift rosters, state taxes, and department policies requiring team-level overrides.
2. In-flight and historical payroll runs must remain immutable; modifying an organization setting (such as updating the PF wage ceiling or revising standard days per period) must never retrospectively alter finalized payslips or active draft calculations.
3. Access to configuration settings must remain strictly aligned with the least-privilege role model without leaking compensation or structural policy control to departmental Managers or Team Leads.

## Considered Options

1. **Unconstrained Global Permissiveness**: Allow any setting to be overridden at the team level, allow live resolution of settings during payroll calculation, and allow Managers to edit policies for their teams. Rejected because it risks severe labor compliance violations (such as divergent PF rates across teams in the same legal entity), corrupts historical accounting audits, and creates managerial conflicts of interest.
2. **Rigid Code-Level Configuration (Status Quo)**: Retain statutory rates, week-off assumptions, company identity, and leave allowances in code. Rejected because it violates the core goal of full administrative self-service and burdens developers with routine operational maintenance.
3. **Structured Governance with Two-Tier Scope, Immutability Snapshots, and HR Exclusivity**:
   - **Customization Scope Matrix**:
     - _Tier 1 (Org-Wide Only)_: Company Profile (`company_profile`), Payslip Template, Statutory PF and ESI parameters in `salary_rules`, Attendance Code definitions and payroll wage treatments, Central Holiday Calendar (`company_holidays`), Notification Templates (`notification_templates`), and Terminology Display Aliases.
     - _Tier 2 (Org Default with Sparse Team Overrides)_: Professional Tax (PT amount and gross threshold), Standard Days per Period, Late Arrivals per LOP, Week-Off Patterns (5-day, 6-day, alternate Saturdays, custom days), Leave Rules (`leave_rules`: monthly allowance, annual quota, rollover cap per attendance code), and Approval Chains (`approval_chains`).
   - **Comprehensive Run Snapshot Protection**:
     - Expanding `payroll_runs.rule_snapshot` to freeze all active salary rules, statutory parameters, week-off patterns, leave allowances, and custom deduction labels at run creation time.
     - Historical and draft runs read exclusively from their frozen snapshot, guaranteeing audit reproducibility.
   - **Strict HR/Admin Write Exclusivity**:
     - All administrative configuration tables (`company_profile`, `salary_rules`, `attendance_codes`, `approval_chains`, `approval_chain_stages`, `leave_rules`, `company_holidays`, `notification_templates`) enforce PostgreSQL RLS policies allowing `SELECT` for authenticated users and restricting `INSERT / UPDATE / DELETE` strictly to `hr_admin`.
     - Managers and Team Leads possess zero write permissions over any settings.

## Consequences

- HR and Administrators can self-serve all organizational, operational, statutory, and communication policies without developer intervention.
- Legal entity integrity and Central statutory compliance are protected from fragmented team-level deviations.
- Historical payroll runs and published payslips are completely shielded from subsequent policy changes.
- Operational management is cleanly separated from corporate policy administration.

## Implementation status (2026-09-29)

- **Applied in:** migration 0004 (`rule_snapshot`) and the immutability triggers on published payroll. From-scratch replay of migrations 0000 to 0059 succeeds (`tests/integration/apply-migrations.test.ts`). Whether it is applied in production is confirmed only by `scripts/verify-production.sql`.
- **Verified by:** Published payroll runs and payslips are immutable in the database; 0058 extends the same principle to disbursed payout batches and posted ledger entries (ADR 0029).
