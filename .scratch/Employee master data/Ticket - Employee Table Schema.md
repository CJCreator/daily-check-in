# Employee Table Schema

> **Label:** `wayfinder:grilling`  
> **Parent:** Employee Master Data Spec - Wayfinder Map  
> **Status:** Closed ✅  
> **Decision:** Implemented via Migration `0048_employee_master_data_expansion.sql` and `src/lib/employee.functions.ts`. Table schema expanded with demographics (dob, gender, emergency contacts, current/permanent addresses), classification (`full_time`, `part_time`, `contractor`, `intern`, `hourly`), pay frequency (`monthly`), tax regime (`new`, `old`), archival flags (`deleted_at`, `is_archived`), format regex checks (PAN, IFSC), and child `employee_salary_history` table for temporal compensation versioning.

---

## Question

What is the exact schema for the `employees` table (or equivalent) covering:

- Core demographics: name, DOB, gender, contact, address
- Employment: join date, exit date, status (active/inactive/terminated), classification (full-time, part-time, contractor, hourly/salaried)
- Compensation: base salary, pay frequency, salary versioning/timestamping
- Tax identifiers: PAN, UAN, ESI, PF number — uniqueness, validation, indexing
- Banking: bank name, account number, IFSC, account holder name (from Gap 4.1 in Payroll gaps)
- Org links: department, designation, reporting manager, team
- Audit fields: created_at, updated_at, created_by, updated_by
- Soft delete / archive strategy for exited employees

Constraints to decide:

- Which fields are mandatory vs optional at create vs. at payroll cutoff
- Unique constraints and indexes (especially tax IDs)
- Foreign key relationships to departments, teams, designations, managers
- Row-level security policies for HR/admin write, manager read team, employee read self
