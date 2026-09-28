# Existing Database Schema Audit

> **Label:** `wayfinder:task`  
> **Parent:** Employee Master Data Spec - Wayfinder Map  
> **Status:** Closed ✅ (Report: `.scratch/db-schema-audit.md`)

---

## Question

Audit the current Supabase/PostgreSQL schema for employee-related tables to inform the new design:

**Tasks:**

1. Export current schema for: `employees`, `teams`, `departments` (if exists), `designations` (if exists), `salary_rules`, `payslips`, `payroll_runs`
2. Document current columns, types, constraints, indexes, RLS policies
3. Identify gaps vs. requirements in Employee Table Schema ticket
4. Note any existing data that would need migration
5. Check for existing triggers, functions, or computed columns related to employee data

**Deliverable:** Markdown report in `.scratch/db-schema-audit.md` with:

- Current table definitions (DDL)
- Gap analysis table
- Migration complexity assessment (low/medium/high per table)
- Recommended migration strategy (expand-contract, parallel run, big bang)

**Assignee:** Agent (AFK) — can be done by querying Supabase directly
