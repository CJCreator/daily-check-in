# Temporal/Versioned Data Strategy

> **Label:** `wayfinder:grilling`  
> **Parent:** Employee Master Data Spec - Wayfinder Map  
> **Status:** Closed ✅  
> **Decision:** Hybrid Strategy selected: (1) Main tables (`employees`, `teams`) maintain current operational state; (2) Temporal changes tracked via dedicated child tables (`employee_salary_history` with `effective_from`/`effective_to`); (3) Payroll run immutability guaranteed by deep-cloning rules and employee states into `payroll_runs.rule_snapshot` and typed column snapshots on `payslips` at run creation.

---

## Question

How to model time-varying employee data:

- Salary changes (base salary, allowances, pay frequency) — must retain history for payslip reproducibility
- Role/designation changes
- Department/team/cost-center transfers
- Reporting manager changes
- Employment status transitions (active → notice_period → clearance_pending → settled_and_archived)

Options to evaluate:

1. **Effective-dated rows** (SCD Type 2): `valid_from`, `valid_to` on each versioned table; current row has `valid_to = infinity`
2. **Event-sourced**: Immutable event log (salary_changed, role_changed, transferred) with projections
3. **Audit/history tables**: Separate `employee_salary_history`, `employee_org_history` etc. triggered on change
4. **Hybrid**: Current state in main table + history table for audit

Must support:

- Point-in-time queries for payroll runs (what was salary on period_end?)
- Payslip reproducibility (rule_snapshot pattern from CONTEXT.md)
- Efficient "current state" reads for UI
- Migration from existing schema if applicable
