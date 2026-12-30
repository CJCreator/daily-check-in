# 0021: Customization governance, scope matrix, and payroll snapshot protection

We established a two-tier customization scope matrix, froze active rules in `payroll_runs.rule_snapshot` at run creation, and restricted administrative writes to authorized HR and Admin roles.

## Status

Accepted

## Context

Administrative settings grew to cover attendance codes, approval chains, statutory rates, company profiles, payslip templates, week-off schedules, leave rules, notification templates, and display labels:

1. Legal-entity identity and national statutory rates must stay uniform across the organization. Shift rosters, state taxes, and team policies need team-level overrides.
2. Changing a setting (such as a statutory wage ceiling or standard days per period) must not alter active draft calculations or finalized payslips.
3. Configuration writes must follow least-privilege access without granting compensation or policy control to Managers or Team Leads.

## Considered options

1. **Allow overrides everywhere and read live settings.** Rejected. It risks inconsistent PF rates across teams, breaks historical audits, and lets managers edit their own policies.
2. **Keep settings hardcoded in source code.** Rejected. Routine policy changes would require developer deploys.
3. **Two-tier scope matrix, run snapshots, and permission-gated writes.**
   - **Tier 1 (organization-wide only):** `company_profile`, payslip template, statutory PF and ESI parameters in `salary_rules`, `attendance_codes` definitions and payroll treatments, `company_holidays`, `notification_templates`, and terminology aliases.
   - **Tier 2 (organization default with sparse team overrides):** Professional Tax (amount and gross threshold), standard days per period, late arrivals per LOP, week-off patterns, `leave_rules` (monthly allowance, annual quota, carry-forward cap, sandwich rule), and `approval_chains`.
   - **Run snapshot protection:** `payroll_runs.rule_snapshot` freezes active salary rules, statutory parameters, week-off patterns, leave allowances, and custom deduction labels when a run is created. Draft and historical runs read from that snapshot.
   - **Write exclusivity and scoped reads:** Managers and Team Leads cannot write administrative settings. Policies originally checked `hr_admin` directly; migrations `0067` through `0074` and `0114_admin_permissions_spec.sql` moved authorization to `can()` with the `admin` role alongside `hr_admin`. Migrations `0065`, `0077`, and `0147` scoped reads of company profile and reference tables to users with an employee record.

## Consequences

- HR and Admin update organizational, statutory, operational, and communication policies without code deploys.
- National statutory parameters stay consistent across the legal entity.
- Historical payroll runs and published payslips stay insulated from later policy edits.
- Operational management is separated from policy administration.

## Implementation status

- **Applied in:**
  - Migration `0004`: `payroll_runs.rule_snapshot` and immutability triggers on published payroll.
  - Migrations `0065`, `0077`, and `0147`: scoped reads on `company_profile`, `locations`, and `document_types` to current employees (removing `hr_admin` role literals from reference reads in `0147`).
  - Migrations `0067` through `0074` and `0114_admin_permissions_spec.sql`: permission-based policies via `can()`, adding `admin` alongside `hr_admin`.
  - Migration `0078_drop_payouts_and_gl.sql`: dropped the unused `0051` and `0058` payout and general-ledger tables.
  - Migration `0121_payment_batch_wiring.sql`: added the minimal `payment_batches` table for recording bank sheet downloads (see ADR 0029).
  - Migration `0149_salary_revision_atomic.sql` (may not be applied in production yet): atomic `record_salary_revision(...)` RPC.
  - Migration `0154_apply_attendance_overrides.sql` (may not be applied in production yet): atomic `apply_attendance_overrides(...)` RPC.
