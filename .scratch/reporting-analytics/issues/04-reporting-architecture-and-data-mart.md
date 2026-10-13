# Issue 04: Reporting Architecture & Data Mart

> **Label:** `wayfinder:task`  
> **Parent:** Payroll Reporting & Analytics - Wayfinder Map  
> **Status:** Closed ✅  
> **Decision:** Decided against a separate OLAP data mart or heavy materialized views; reporting is served via on-demand indexed PostgreSQL queries over immutable finalized payroll runs and accumulators.

---

## Context & Objectives

Evaluate whether a separate reporting data mart or OLAP pipeline is necessary for enterprise payroll analytics:
1. **Query Workload:**
   - Payroll runs are executed once per calendar month.
   - Run sizes range from dozens to hundreds of employees.
   - Reporting queries operate strictly on finalized, immutable records (`payroll_runs.status = 'finalized'`).
2. **Architectural Evaluation:**
   - **Alternative A: Dedicated OLAP Data Mart / Materialized Views.**
     - Pros: Precomputed cube aggregates.
     - Cons: Introduces cache invalidation complexity, schema synchronization overhead, and potential drift from the transaction ledger.
   - **Alternative B: On-Demand Indexed PostgreSQL Queries (Adopted).**
     - Pros: Zero drift risk, immediate consistency, leverages Postgres indexes on `(payroll_run_id)`, `(employee_id)`, and `(created_at)`, preserves RLS security policies.
     - Sizing: PostgreSQL comfortably executes aggregations across hundreds of payslips in $< 5\text{ms}$.
3. **Pre-Cutover History:**
   - Historical records prior to system cutover are preserved in external audit archives; current system reports begin cleanly from the initial operational cutover date.
4. **Filing Portals Integration Contract:**
   - The system boundary terminates at verified, compliant export files (ECR text, CSV returns). Direct machine-to-machine filing into government portals is treated as an external integration contract.

---

## Technical Implementation & Verification

- **Decisions Recorded:** `.scratch/reporting-analytics/map.md`.
- **Implementation:** `src/lib/payroll-reports.ts`, `src/lib/payroll-reports.functions.ts`.
