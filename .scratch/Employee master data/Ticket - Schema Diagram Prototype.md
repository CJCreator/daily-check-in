# Schema Diagram Prototype

> **Label:** `wayfinder:prototype`  
> **Parent:** Employee Master Data Spec - Wayfinder Map  
> **Status:** Closed ✅ (Delivered: [`.scratch/Employee master data/schema-diagram.md`](schema-diagram.md))

---

## Question

Create a concrete schema diagram (Mermaid ERD or dbdiagram.io) for the Employee Master Data model incorporating decisions from:

- Employee Table Schema
- Org Hierarchy Modeling
- Temporal/Versioned Data Strategy
- Tax ID Management

**Deliverable:**

- Mermaid ERD in markdown format showing tables, columns, types, constraints, indexes, FK relationships
- Focus on: `employees`, `departments`, `teams`, `designations`, `employee_org_history`, `employee_salary_history`, `tax_ids`, `employee_bank_details`, `audit_logs`
- Include RLS policy annotations
- Version-controlled in repo for review

This prototype will be reacted to by stakeholders to validate the data model before finalizing the spec.
