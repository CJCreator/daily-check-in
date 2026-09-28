# Data Subject Rights (GDPR/CCPA)

> **Label:** `wayfinder:grilling`  
> **Parent:** Employee Master Data Spec - Wayfinder Map  
> **Status:** Closed ✅  
> **Decision:** Data subject rights implemented according to Indian DPDP Act 2023 and GDPR/CCPA: (1) Self-service dossier export covering demographics, attendance logs, leave ledgers, and payslips; (2) Soft-deletion via `deleted_at` and `is_archived`; (3) Statutory 8-year financial retention lock preventing deletion of tax/payroll ledger items; (4) Post-retention anonymization replacing PII with salted hashes while preserving financial aggregations.

---

## Question

Design workflows for data subject rights requests:

**Access/Export (Right to Access / Data Portability):**

- Employee self-service: "Download my data" button → generates JSON/CSV with all personal data, attendance, payslips, leave, audit trail
- HR-admin: Bulk export for any employee
- Format: Machine-readable (JSON) + human-readable (PDF summary)
- Scope: All tables referencing employee_id; include derived/calculated data
- Timeline: Respond within 30 days (GDPR) / 45 days (CCPA)

**Deletion/Anonymization (Right to Erasure / Right to be Forgotten):**

- Trigger: Employee request after exit + statutory retention period expired
- What can be deleted: PII, contact, address, bank details, tax IDs
- What must be retained: Payroll records (statutory 7 years), audit logs (tamper-evident), compliance exports
- Anonymization strategy: Replace PII with hashed tokens; break link to identity but preserve referential integrity for aggregates
- Cascade: Soft-delete employee record; anonymize in dependent tables; mark audit log entries as "subject_anonymized"

**Correction (Right to Rectification):**

- Self-service for contact, address, bank details (with approval for bank/tax changes)
- HR-admin correction for any field with audit trail
- Validation: Same as create (format, uniqueness for tax IDs)
- Notification: Downstream modules notified of corrections via events

**Decisions:**

- Automation level: Self-service portal vs. HR-admin ticket workflow
- Verification: Identity proof required for deletion requests
- Audit: All rights requests logged with requestor, decision, timeline, data scope
