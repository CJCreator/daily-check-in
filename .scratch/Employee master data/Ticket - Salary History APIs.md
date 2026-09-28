# Salary History APIs

> **Label:** `wayfinder:grilling`  
> **Parent:** Employee Master Data Spec - Wayfinder Map  
> **Status:** Closed ✅  
> **Decision:** Implemented via `employee_salary_history` table (migration 0048) and server functions in `src/lib/employee.functions.ts`:
>
> - `recordSalaryRevision`: HR-only atomic revision recording with previous/new salary metadata and critical audit logging.
> - `getEmployeeSalaryHistory`: Paginated/ordered history with authorization checks (HR Admin or self-view).
> - `getSalaryAsOf`: Point-in-time effective salary lookup for historical and retroactive payroll recalculations.

---

## Question

Design salary history API contracts for:

- **Point-in-time lookup**: `GET /employees/{id}/salary?as_of=2025-01-31` → returns effective salary on that date
- **History list**: `GET /employees/{id}/salary/history` → paginated list of all changes with effective dates, changed_by, change_reason
- **Bulk export**: `GET /salary/history?team_id=X&from=2025-01-01&to=2025-12-31` → CSV/Excel for compliance
- **Change notifications**: Event payload when salary changes (for downstream modules)

Decisions:

- Response shape: include base_salary, pay_frequency, allowances breakdown, effective_from, effective_to, version
- Filtering: by date range, by change type (promotion, increment, correction)
- Authorization: HR/admin full access; manager team-only; employee self-only
- Integration with `payroll_runs.rule_snapshot` for reproducibility
- Versioning strategy: semantic versioning of salary records vs. simple sequence numbers
