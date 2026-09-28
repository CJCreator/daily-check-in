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
