# 0016: Statutory Deduction Rate Parameterization and Organization-Wide Scoping

To eliminate developer deployments when Indian statutory labor authorities revise statutory rates, caps, or contribution wage thresholds, we decided to parameterize Provident Fund (PF) and Employee State Insurance (ESI) rates and ceilings in `salary_rules` with strict input range validation, while constraining PF and ESI customization strictly to the organization-wide default rule.

## Status

Accepted (Amends ADR 0001)

## Context

ADR 0001 intentionally hardcoded standard statutory rates for PF (12% of basic wage, ₹15,000 ceiling) and ESI (0.75% of gross pay, ₹21,000 threshold) in `src/lib/payroll.ts` to simplify the initial release. However:

1. Statutory ceilings and rates periodically adjust (such as proposed increases to the EPFO ₹15,000 wage ceiling to ₹21,000, or historical ESI contribution rate reductions from 1.75% to 0.75%).
2. Requiring an application code release and deployment to update statutory numbers violates the principle of administrative self-service.
3. While Professional Tax (PT) is state-specific and legitimately varies by team or regional office, PF and ESI are Central Government statutory regulations that apply uniformly to all covered employees across the legal entity. Allowing per-team overrides for PF and ESI risks unintentional statutory non-compliance.

## Considered Options

1. **Retain Hardcoded Constants in Application Code (Status Quo)**: Continue maintaining rates in `src/lib/payroll.ts`. Rejected because it requires developer intervention for routine statutory updates.
2. **Full Org and Per-Team Statutory Overrides**: Expose PF/ESI rates and ceilings on both org-wide rules and team-level overrides. Rejected because Central statutory rates are not discretionary by department, and letting team leads or departmental admins alter statutory deduction rates creates legal compliance liability.
3. **Organization-Level Parameterization with Input Guardrails**:
   - Add four fields to `salary_rules`: `pf_rate_percentage` (default 12.0), `pf_wage_ceiling` (default 15000), `esi_rate_percentage` (default 0.75), and `esi_wage_ceiling` (default 21000).
   - Constrain editing of these 4 fields strictly to the Organization Default (`team_id IS NULL`). Team overrides inherit these 4 fields from the org level unconditionally.
   - Enforce UI and backend range clamps: PF rate (0%–30%), PF wage ceiling (≥ ₹0), ESI rate (0%–10%), ESI ceiling (≥ ₹0).

## Consequences

- HR/Admin can update statutory rates and caps directly via the `/salary-rules` settings screen.
- Existing and past payroll runs remain strictly protected because `payroll_runs` snapshots all rule parameters into `rule_snapshot` at run creation time.
- Professional Tax remains configurable per team, while PF and ESI remain unified across the organization.

## Implementation status (2026-09-29)

- **Applied in:** migration 0018 (statutory columns on `salary_rules`). From-scratch replay of migrations 0000 to 0059 succeeds (`tests/integration/apply-migrations.test.ts`). Whether it is applied in production is confirmed only by `scripts/verify-production.sql`.
- **Verified by:** The run snapshot copies every rule column (F1, `src/lib/payroll.functions.ts`), so the parameterised rates are what payslips use.
