# 0001: Statutory Payroll Deductions Modeling

To support Indian statutory payroll compliance (PF, ESI, PT, and TDS) without incurring the overhead of complex multi-component wage structures, we decided to calculate Basic Wage as a configurable percentage (default 50%) of Base Salary, compute statutory line items automatically with manual override capability in draft status, and persist itemized deductions and statutory identifiers (PAN, UAN, ESI) as explicit, typed columns on the `payslips` table.

## Status

Accepted

## Context

Prior to this decision, the system stored only a single flat `deductions` number on draft payslips, lacking any breakdown for PF, ESI, Professional Tax, or TDS, and omitted employee identity numbers (PAN/UAN/ESI). Real payroll operations require distinct, auditable line items, compliance with statutory wage caps, and immutable historical records on published payslips.

## Considered Options

1. **Full component salary structure**: Introduce tables for earnings components (Basic, HRA, Special Allowance, etc.). Rejected for phase 1 due to high migration and operational complexity before the first real run.
2. **Generic JSONB deduction breakdown**: Store line items in an unconstrained JSON field on `payslips`. Rejected because statutory reporting and tax filing exports require strict database schema enforcement and typed aggregations.
3. **Derived Basic wage ratio with explicit payslip columns**: Store configuration ratios in `salary_rules`, statutory toggles/IDs on `employees`, and dedicated columns on `payslips`.

## Consequences

- `employees` requires new fields: `pan`, `uan`, `esi_number`, `is_pf_eligible`, `pf_capped`, `is_esi_eligible`, and `monthly_tds`.
- `salary_rules` requires: `basic_percentage`, `pt_amount`, and `pt_threshold_gross`.
- `payslips` requires explicit columns: `deduction_pf`, `deduction_esi`, `deduction_pt`, `deduction_tds`, `deduction_other`, `total_deductions`, plus snapshotted `pan`, `uan`, and `esi_number`.
- Payslip PDFs and UI views will render the full statutory breakdown.
