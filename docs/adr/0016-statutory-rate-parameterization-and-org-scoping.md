# 0016: Statutory deduction rate parameterization and org-wide scoping

We store Provident Fund (PF) and Employee State Insurance (ESI) rates and wage ceilings in `salary_rules` with range validation. Only the organization-wide default rule (`team_id IS NULL`) may edit PF and ESI settings.

## Status

Accepted (amends ADR 0001)

## Context

ADR 0001 hardcoded PF (12% of basic wage, ₹15,000 ceiling) and ESI (0.75% of gross pay, ₹21,000 threshold) in `src/lib/payroll.ts`. Statutory labor authorities revise these figures over time, such as the EPFO wage ceiling increase from ₹15,000 to ₹25,000 effective 2026-09-17 (S.O. 5109(E)). Requiring code deploys for statutory updates blocks HR self-service.

Unlike Professional Tax (PT), which varies by state, PF and ESI apply uniformly across the legal entity. Letting team overrides modify PF or ESI creates legal compliance risk.

## Considered options

1. **Keep hardcoded constants**: Maintain statutory rates in `src/lib/payroll.ts`. Rejected because every statutory revision requires a release.
2. **Allow per-team PF and ESI overrides**: Expose statutory fields on both organization and team rules. Rejected because central statutory rates cannot vary by department.
3. **Org-level parameterization with range guards**: Store PF and ESI fields in `salary_rules`, restrict editing to `team_id IS NULL`, and enforce range validation in both UI and backend.

## Consequences

- `salary_rules` adds four columns: `pf_rate_percentage` (default `12.0`), `pf_wage_ceiling` (default `25000` effective 2026-09-17 under S.O. 5109(E), replacing the earlier `15000` default; date-aware via `src/lib/epf-ceiling.ts` and migration `0138`), `esi_rate_percentage` (default `0.75`), and `esi_wage_ceiling` (default `21000`).
- Only the organization default (`team_id IS NULL`) can edit these four columns. Team overrides inherit them unconditionally.
- UI and backend clamp inputs to PF rate 0% to 30%, PF wage ceiling >= ₹0, ESI rate 0% to 10%, and ESI ceiling >= ₹0.
- Existing and past payroll runs stay protected because `payroll_runs.rule_snapshot` captures all rule columns when a run is created (`src/lib/payroll.functions.ts`).
- Professional Tax supports team rules and org-wide state rules in `pt_state_rules` (migration `0125`).

## Implementation status

- Statutory columns on `salary_rules` were added in migration `0018`.
- Date-aware EPF ceiling handling (₹15,000 before 2026-09-17 and ₹25,000 on or after 2026-09-17) was added in migration `0138` and `src/lib/epf-ceiling.ts`.
- Org-wide state Professional Tax rules live in `pt_state_rules` (migration `0125`).
