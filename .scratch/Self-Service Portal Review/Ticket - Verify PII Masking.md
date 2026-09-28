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
