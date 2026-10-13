# Employee Master Data Spec - Wayfinder Map

> **Label:** `wayfinder:map`  
> **Status:** Completed ✅  
> **Date:** September 2026

---

## Destination

A detailed specification document for the Employee Master Data module covering data model, APIs, security, integration points, and edge cases — ready to hand off to implementation teams.

## Notes

**Domain:** Attendance & Payroll system (Indian compliance context)  
**Skills to consult:** `domain-modeling`, `supabase-postgres-best-practices`, `grilling`, `research`  
**Standing preferences:** Follow existing CONTEXT.md glossary; use Supabase/PostgreSQL with RLS; maintain audit trails; PII encryption at rest.
**Research in progress:** Compliance requirements (DPDP Act, Labour Codes, retention schedules) — subagent running.

## Decisions so far

- [Employee Table Schema](Ticket%20-%20Employee%20Table%20Schema.md): CLOSED. Schema expanded via migration `0048_employee_master_data_expansion.sql` and `employee.functions.ts` with demographics (dob, gender, contacts, addresses), classification (`full_time`, etc.), pay frequency, tax regime (`new`/`old`), soft deletion, format checks, and child `employee_salary_history` table.
- [Existing DB Schema Audit](Ticket%20-%20Existing%20DB%20Schema%20Audit.md): CLOSED. Comprehensive schema audit report delivered at [`.scratch/db-schema-audit.md`](../db-schema-audit.md).
- [Salary History APIs](Ticket%20-%20Salary%20History%20APIs.md): CLOSED. Implemented `recordSalaryRevision`, `getEmployeeSalaryHistory`, and `getSalaryAsOf` in `src/lib/employee.functions.ts` backed by `employee_salary_history` and `audit_logs`.
- [Tax ID Management](Ticket%20-%20Tax%20ID%20Management.md): CLOSED. Typed columns on `employees` with DB format checks (PAN regex, UAN 12 digits, ESI 17 digits) and partial unique indexes in migration 0048.
- [Duplicate Detection](Ticket%20-%20Duplicate%20Detection.md): CLOSED. Unique partial indexes prevent active duplicate tax IDs; email/phone validated on entry; soft archival (`is_archived`) preserves auditability.
- [Org Hierarchy Modeling](Ticket%20-%20Org%20Hierarchy%20Modeling.md): CLOSED. Multi-tier hierarchy with `reporting_manager_id`, `skip_level_manager_id`, `teams.lead_employee_id`, and `manager_teams`.
- [Temporal/Versioned Data Strategy](Ticket%20-%20Temporal%20Versioned%20Data%20Strategy.md): CLOSED. Hybrid model with current state in `employees` and temporal revisions in `employee_salary_history` and `rule_snapshot`.
- [Special Employment States](Ticket%20-%20Special%20Employment%20States.md): CLOSED. Extended status enum (`active`, `notice_period`, `clearance_pending`, `settled_and_archived`, `lwop`, `suspended`, `sabbatical`, `garden_leave`) with attendance/payroll gates.
- [PII Protection](Ticket%20-%20PII%20Protection.md): CLOSED. 3-tier protection: DB column grants revoked from client, server-function mediation with audit logging, UI masking.
- [Audit Logging](Ticket%20-%20Audit%20Logging.md): CLOSED. Append-only `public.audit_logs` table with DB-level immutability triggers and 8-year statutory retention.
- [Data Subject Rights](Ticket%20-%20Data%20Subject%20Rights.md): CLOSED. Self-service dossier export, soft-delete archival, and 8-year financial ledger retention lock per DPDP Act.
- [Mid-Period Transfers](Ticket%20-%20Mid%20Period%20Transfers.md): CLOSED. Single monthly payslip with calendar-day proportional cost center allocation.
- [Event-Driven Integration](Ticket%20-%20Event%20Driven%20Integration.md): CLOSED. Realtime broadcast channels and PostgreSQL LISTEN/NOTIFY envelopes for downstream synchronization.
- [Schema Diagram Prototype](Ticket%20-%20Schema%20Diagram%20Prototype.md): CLOSED. Published at [`.scratch/Employee master data/schema-diagram.md`](schema-diagram.md).
- [API Contract Prototype](Ticket%20-%20API%20Contract%20Prototype.md): CLOSED. Published at [`.scratch/Employee master data/api-contract.yaml`](api-contract.yaml).

## Not yet specified

_All tickets in this track have been resolved and specified._

## Tickets Created

### Grilling (HITL - design decisions)

- [Employee Table Schema](Ticket%20-%20Employee%20Table%20Schema.md)
- [Org Hierarchy Modeling](Ticket%20-%20Org%20Hierarchy%20Modeling.md)
- [Temporal/Versioned Data Strategy](Ticket%20-%20Temporal%20Versioned%20Data%20Strategy.md)
- [Tax ID Management](Ticket%20-%20Tax%20ID%20Management.md)
- [Salary History APIs](Ticket%20-%20Salary%20History%20APIs.md)
- [Event-Driven Integration](Ticket%20-%20Event%20Driven%20Integration.md)
- [PII Protection](Ticket%20-%20PII%20Protection.md)
- [Audit Logging](Ticket%20-%20Audit%20Logging.md)
- [Data Subject Rights](Ticket%20-%20Data%20Subject%20Rights.md)
- [Mid-Period Transfers](Ticket%20-%20Mid%20Period%20Transfers.md)
- [Duplicate Detection](Ticket%20-%20Duplicate%20Detection.md)
- [Special Employment States](Ticket%20-%20Special%20Employment%20States.md)

### Research (AFK - external knowledge)

- [HRIS Integration](Ticket%20-%20HRIS%20Integration.md) ✅ **Complete** — see `hris-integration-research.md`
- [Compliance Research](Ticket%20-%20Compliance%20Research.md) ✅ **Complete** — see `compliance-research.md`

### Prototype (HITL - concrete artifacts)

- [Schema Diagram Prototype](Ticket%20-%20Schema%20Diagram%20Prototype.md)
- [API Contract Prototype](Ticket%20-%20API%20Contract%20Prototype.md)

### Task (manual work before decisions)

- [Existing DB Schema Audit](Ticket%20-%20Existing%20DB%20Schema%20Audit.md) ✅ **Complete** — see [`.scratch/db-schema-audit.md`](../db-schema-audit.md)
- [HRIS Test Access Provisioning](Ticket%20-%20HRIS%20Test%20Access%20Provisioning.md) — 👤 **Assigned to Human (HITL)** (unblocked, target Keka)

## Out of scope

_No items ruled out of scope yet._
