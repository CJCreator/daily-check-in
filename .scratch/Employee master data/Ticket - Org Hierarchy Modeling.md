# Org Hierarchy Modeling

> **Label:** `wayfinder:grilling`  
> **Parent:** Employee Master Data Spec - Wayfinder Map  
> **Status:** Closed ✅  
> **Decision:** Multi-tier reporting topology: (1) `employees.reporting_manager_id` and `skip_level_manager_id` for individual supervisory chains; (2) `teams` with `lead_employee_id` (1:1) and `department` cost-center string; (3) `manager_teams` mapping department managers to multiple teams (1:many); (4) Approval chains bind Stage 1 to Team Lead and Stage 2 to Department Manager with automated stage-skipping when roles are vacant or self-approving.

---

## Question

How should organizational hierarchy be modeled to support:

- Departments (cost centers) with optional parent-child relationships
- Teams with Team Lead (1:1) and Manager (1:many) assignments per CONTEXT.md topology
- Designations/roles with pay-band or grade associations
- Reporting chains: employee → Team Lead → Reporting Manager → HR/Admin
- Cross-functional reporting (dotted lines) if needed
- Historical org structure for point-in-time queries (e.g., "who was this employee's manager in Jan 2025?")

Decisions needed:

- Single `departments` table with self-referential parent_id vs. separate hierarchy table
- Team Lead and Manager as separate roles on `teams` table vs. separate assignment tables
- Designation as a lookup table with grade/pay-band metadata
- Effective-dated org assignments vs. event-sourced org changes
- How team membership changes propagate to approval chains (per CONTEXT.md: new team inherits Org Default chain)
