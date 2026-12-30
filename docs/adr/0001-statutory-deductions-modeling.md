# 0001: Statutory payroll deductions modeling

We calculate Basic Wage as a configurable percentage (default 50%) of Base Salary and persist itemized deductions and statutory identifiers (PAN, UAN, and ESI) as typed columns on `payslips`. Manual overrides remain available while a payroll run is in `draft` status.

## Status

Accepted (amended by ADR 0016; TDS superseded by ADR 0026)

## Context

Previously, the system stored a single `deductions` number on draft payslips. It had no breakdown for PF, ESI, Professional Tax, or TDS, and it omitted employee identifiers (`pan`, `uan`, and `esi_number`). Payroll operations require itemized, auditable line items, statutory wage caps, and immutable historical records on published payslips.

## Considered options

1. **Full component salary structure**: Add separate tables for Basic, HRA, and Special Allowance. Rejected in phase 1 to avoid high migration and operational complexity before the first payroll run.
2. **Generic JSONB deduction breakdown**: Store line items in an unconstrained JSON column on `payslips`. Rejected because statutory reports and tax exports require strict schema enforcement and typed aggregations.
3. **Derived Basic wage ratio with explicit payslip columns**: Store configuration ratios in `salary_rules`, statutory flags and IDs on `employees`, and dedicated columns on `payslips`.

## Consequences

- `employees` stores `pan`, `uan`, `esi_number`, `is_pf_eligible`, `pf_capped`, `is_esi_eligible`, and `monthly_tds`.
- `salary_rules` stores `basic_percentage`, `pt_amount`, and `pt_threshold_gross`. Under ADR 0016 (migration `0018`), PF and ESI rates and ceilings also moved to `salary_rules` instead of remaining hardcoded in `src/lib/payroll.ts`.
- The EPF wage ceiling is date-aware through `src/lib/epf-ceiling.ts` (migration `0138`): ₹15,000 before 2026-09-17 and ₹25,000 on or after 2026-09-17 (S.O. 5109(E)).
- Professional Tax supports both `salary_rules` fields and state rules in `pt_state_rules` (migration `0125`).
- Under ADR 0026, the system computes TDS automatically from income tax declarations and slabs. `employees.monthly_tds` acts as a manual override only.
- `payslips` stores `deduction_pf`, `deduction_esi`, `deduction_pt`, `deduction_tds`, `deduction_other`, and `total_deductions`, plus snapshotted `pan`, `uan`, and `esi_number`.
- Payslip PDFs and UI views render the itemized statutory breakdown.
