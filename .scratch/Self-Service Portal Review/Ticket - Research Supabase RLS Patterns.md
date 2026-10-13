# Research: Supabase RLS Patterns

> **Label:** `wayfinder:research`  
> **Parent:** Self-Service Portal Review - Wayfinder Map  
> **Status:** Resolved ✅  
> **Resolution:** Comprehensive RLS defense-in-depth across migrations 0036, 0038, 0054, 0055, and 0056 establishing least privilege for multi-tenant employee/manager/HR hierarchy.

---

## Question

Research: **Supabase RLS best practices for multi-tenant HRIS with employee/manager/HR roles**

**What we need to know**:

- Recommended RLS patterns for hierarchical access (employee → manager → HR → admin)
- Performance implications of complex policies with joins
- `auth.uid()` vs `auth.jwt()` claims for role checks
- Policy debugging tools (Supabase dashboard, `EXPLAIN ANALYZE`)
- Migration strategy for policy changes (zero-downtime)
- Column-level security vs view-based masking for PII

**Deliverable**: Markdown research note at `.scratch/Self-Service Portal Review/rls-research.md` with findings and recommendations for this codebase.

**Type**: research (AFK) — can run in parallel

---

## Answer

### 1. Database Architecture & Remediation History
- **Security Definer Helpers (`0036_rls_hardening.sql`):** Uses cached session functions (`public.current_employee_id()`, `public.is_admin()`, `public.is_hr()`, `public.can_view_employee()`) avoiding recursive policy joins and token spoofing.
- **Column-Level Revocation (`0038_revoke_employee_sensitive_columns.sql`):** Revoked `SELECT` privileges on sensitive columns (`pan_number`, `uan_number`, `bank_account_number`, `base_salary`) from the `authenticated` role; queries MUST go through server functions or security-definer views.
- **Audit Ledger Remediations (`0054_remediate_manager_tax_payout_leakage.sql`, `0055_fix_manager_employee_updates.sql`, `0056_lock_down_rpc_execution.sql`):**
  - Resolved manager leakage on `employee_tax_declarations` and `payout_batches` (N6).
  - Blocked managers from directly updating employee records (N5).
  - Explicitly revoked anonymous execution grants on 28 stored functions (N7).

### 2. Implementation & Performance
- All 25+ application tables have `ALTER TABLE ... ENABLE ROW LEVEL SECURITY;`.
- Indexes defined on `(employee_id)`, `(company_id)`, and `(created_at)` ensuring RLS-filtered queries remain within execution plan bounds.

### 3. Test Verification
- Tested in real database test suites (`tests/integration/rls-hardening.test.ts`, `tests/integration/audit-ledger-security.test.ts`) verifying strict isolation between employee, team lead, manager, and HR roles.
