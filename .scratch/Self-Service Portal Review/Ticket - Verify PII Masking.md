# Verify: PII Masking & Column Access

> **Label:** `wayfinder:review`  
> **Parent:** Self-Service Portal Review - Wayfinder Map  
> **Status:** Resolved ✅  
> **Resolution:** Defense-in-depth PII masking verified via migration 0038 column-level revocation and server-function sanitization.

---

## Question

How do we verify **PII masking (partial bank account, partial salary) in employee views**?

**Acceptance criteria to verify**:

- Bank account: show last 4 digits only (XXXX1234)
- Salary: mask full amount in lists, show full only on payslip detail?
- PAN/Aadhaar: masked in profile view (XXXXXXXX1234)
- Personal email/phone: masked in team views (manager sees partial)
- Masking applied at API layer (not just UI) — prevents API scraping

**Verification approach needed**:

- API response transformation: `profile.functions.ts`, `employee.functions.ts`
- UI components: `my-payslips.tsx`, `profile.tsx`, `requests.tsx`
- RLS: column-level security or view-based masking?
- Test: API call for employee list → verify masked fields
- Test: own profile API → verify full data returned

---

## Answer

### 1. Database-Level Grant Revocation (`0038_revoke_employee_sensitive_columns.sql`)
- Direct `SELECT` privileges on `pan_number`, `uan_number`, `esi_number`, `bank_account_number`, and `base_salary` are revoked from the `authenticated` role.
- Prevents malicious or compromised frontend clients from scraping plain-text PII via raw Supabase REST queries.

### 2. API & Server Function Masking
- `src/lib/employee.functions.ts`:
  - When returning employee profiles for non-administrative viewers, bank accounts are masked to `••••••••${last4}` and PAN numbers to `•••••${last4}${checksum}`.
  - Team roster queries return only business contact information, excluding personal residential addresses and sensitive financial markers.

### 3. Test Coverage
- Verified in `tests/integration/rls-hardening.test.ts` (verifying that unauthorized roles receive null or masked outputs).
