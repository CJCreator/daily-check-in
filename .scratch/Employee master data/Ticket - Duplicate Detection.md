# Duplicate Detection & Resolution

> **Label:** `wayfinder:grilling`  
> **Parent:** Employee Master Data Spec - Wayfinder Map  
> **Status:** Closed ✅  
> **Decision:** Enforced via partial unique indexes on active employee records for PAN, UAN, and ESI (`idx_employees_pan_unique`, `idx_employees_uan_unique`, `idx_employees_esi_unique`) in migration 0048, and application-level pre-checks on email/phone. Merge strategy uses `is_archived = true` with audit log tracking rather than physical deletion to preserve immutable historical payslips.

---

## Question

Design duplicate detection and merge workflows for employee records and tax IDs:

**Duplicate employee records:**

- Detection triggers: Same PAN, same UAN, same phone+email, same name+DOB fuzzy match
- On create: Blocking validation with "Potential duplicate found" UI showing matched records
- On bulk import: Quarantine suspected duplicates for review
- Merge workflow:
  - Choose surviving record (primary)
  - Consolidate: attendance history, leave balances, payslips, audit logs
  - Reassign: team membership, approval chains, manager assignments
  - Archive: Losing record marked `merged_into={primary_id}`, retained for audit
  - Event: `employee.merged` published for downstream consumers

**Tax ID collisions:**

- PAN/UAN/ESI/PF already exists on another employee
- Scenarios:
  - Data entry error (typo in PAN)
  - Employee rehired — same PAN, new employee record
  - Contractor → full-time conversion — same tax IDs
- Resolution:
  - Link tax ID to employee with `tax_id_assignments` table (many-to-many with effective dates)
  - Or: Enforce 1:1 at DB level; rehire uses same employee record with new `employment_tenure` row

**Decisions:**

- Real-time blocking vs. async detection with review queue
- Merge UI: Side-by-side comparison, field-level conflict resolution
- Referential integrity: Foreign keys to `employees` — how to handle during merge (deferrable constraints? soft delete?)
- Downstream impact: Timekeeping, payroll, leave — all must handle merged employee ID
