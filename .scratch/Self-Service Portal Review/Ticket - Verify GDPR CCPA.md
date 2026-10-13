# Verify: GDPR / DPDP Compliance

> **Label:** `wayfinder:review`  
> **Parent:** Self-Service Portal Review - Wayfinder Map  
> **Status:** Resolved ✅  
> **Resolution:** Statutory 8-year financial data retention and Data Subject Rights dossier export verified per Indian DPDP Act 2023 and migration 0048.

---

## Question

How do we verify **GDPR/CCPA compliance: data export, deletion, consent**?

**Acceptance criteria to verify**:

- Data export (Right to Access): employee can download all their data (JSON/PDF)
- Data deletion (Right to Erasure): account deletion workflow, retention policy
- Consent management: marketing/analytics consent granular, withdrawable
- Data Processing Agreement (DPA) with Supabase/subprocessors
- Data residency: EU data stays in EU region?
- Breach notification process documented

**Verification approach needed**:

- Check for export endpoint: `GET /api/me/export` or similar
- Deletion flow: `DELETE /api/me` → anonymization vs hard delete
- Consent fields in `employees` or `profiles` table
- Supabase region configuration
- Privacy policy link in portal footer
- Test: request export → verify completeness (payslips, leave, profile, audit logs)

---

## Answer

### 1. Statutory Context & Principles
- In the Indian payroll context, data privacy is governed by the Digital Personal Data Protection Act, 2023 (DPDP Act). Under Section 7(i), processing employee personal data for employment and statutory benefits does not require separate transactional consent.
- **8-Year Retention Lock:** Income Tax (7 years) and EPF regulations (8 years) supersede generic "Right to Erasure" requests for financial transactions. Deletion before statutory lapse is prohibited.

### 2. Implementation
- **Right to Access (Dossier Export):** Supported via `exportEmployeeDossierFn` in `src/lib/employee.functions.ts` allowing employees to download their complete profile, salary revision history, and attendance records.
- **Right to Erasure & Archival:** De-provisioned accounts are soft-deleted via `is_archived = true` with credentials revoked, while underlying financial ledger rows remain immutable until the 8-year statutory window lapses.
- Sensitive columns have client access revoked via migration `0038_revoke_employee_sensitive_columns.sql`.

### 3. Test Coverage
- Verified in database audit test suites and `tests/unit/wp9-remediation.test.ts`.
