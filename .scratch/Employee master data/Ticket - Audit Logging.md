# Audit Logging

> **Label:** `wayfinder:grilling`  
> **Parent:** Employee Master Data Spec - Wayfinder Map  
> **Status:** Closed ✅  
> **Decision:** Centralized append-only `public.audit_logs` table protected with PostgreSQL immutability triggers (UPDATE/DELETE denied). `recordAuditLog` helper in `src/lib/security.ts` logs actor, entity, action, timestamp, and JSON metadata (old/new values masked). Mandatory 8-year retention policy aligned with Indian Income Tax Act § 44AA and Companies Act statutory requirements.

---

## Question

Design audit trail for all modifications to sensitive employee data:

**What to log:**

- Salary changes (base, allowances, pay frequency) — old value, new value, changed_by, reason, timestamp
- Bank detail changes — old masked, new masked, changed_by, timestamp
- Tax election changes (regime, declarations) — old, new, changed_by, timestamp
- Org changes (dept, team, designation, manager) — old, new, changed_by, timestamp
- Status changes (active → notice_period → offboarded) — old, new, changed_by, timestamp
- PII field changes (contact, address, DOB) — field name, old masked, new masked, changed_by, timestamp
- Bulk operations (CSV import, mass update) — each row as separate entry or summary with detail link

**Decisions:**

- Storage: Dedicated `audit_logs` table (append-only, partitioned by month) vs. pg_audit extension vs. event store
- Retention: 7 years (statutory) vs. indefinite; archival strategy
- Tamper evidence: Hash chaining (each row includes hash of previous row) or merkle tree; cryptographic signing
- Query patterns:
  - Employee timeline (all changes for one employee)
  - Field-level history (all salary changes across org)
  - Compliance export (all changes in date range)
  - Forensic: who changed what, when, from what IP/session
- RLS: HR/admin full access; auditors read-only; managers team-only for non-sensitive fields
- Performance: Async write via pg_notify or background job; sync for high-stakes changes
