# 0001: Statutory Payroll Deductions Modeling

To support Indian statutory payroll compliance (PF, ESI, PT, and TDS) without incurring the overhead of complex multi-component wage structures, we decided to calculate Basic Wage as a configurable percentage (default 50%) of Base Salary, apply statutory standard rates for PF and ESI in application code, parameterize Professional Tax in salary rules, accept flat HR-maintained TDS per employee, allow manual override capability in draft status, and persist itemized deductions and statutory identifiers (PAN, UAN, ESI) as explicit, typed columns on the `payslips` table.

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
- `salary_rules` parameterizes: `basic_percentage`, `pt_amount`, and `pt_threshold_gross`.
- Standard statutory rates for PF (12% of basic wage, capped at ₹15,000 wage ceiling) and ESI (0.75% of gross pay for gross <= ₹21,000) are hardcoded standard statutory constants in `src/lib/payroll.ts`; updating these rates or wage ceilings requires an application code change if Indian statutory labor laws change.
- TDS is not dynamically calculated from income tax slabs, but is maintained by HR as a flat monthly deduction (`monthly_tds`) on the employee record.
- `payslips` requires explicit columns: `deduction_pf`, `deduction_esi`, `deduction_pt`, `deduction_tds`, `deduction_other`, `total_deductions`, plus snapshotted `pan`, `uan`, and `esi_number`.
- Payslip PDFs and UI views will render the full statutory breakdown.
