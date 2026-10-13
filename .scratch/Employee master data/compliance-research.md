# Indian Statutory Compliance & Employee Master Data Research

> **Document:** Statutory Payroll & Master Data Compliance Synthesis  
> **Status:** Completed ✅  
> **Reference:** Code on Wages 2019, EPF Act 1952, ESI Act 1948, Income Tax Act 1961, DPDP Act 2023  
> **Repository Citations:** `docs/SEEDED-ONBOARDING-GUIDE.md`, `src/lib/payroll.ts`, `src/lib/tax.ts`, `supabase/migrations/0048_employee_master_data_expansion.sql`

---

## 1. Statutory Legal Framework & Computation Rules

### 1.1 The Code on Wages, 2019 — Basic Wage Floor (50% Rule)
- **Statutory Mandate:** Wages must comprise at least 50% of the employee's total gross remuneration. Specified allowances (HRA, conveyance, overtime, special allowances) exceeding 50% of gross pay are treated as part of the basic wage for statutory calculations (PF, gratuity, social security).
- **Engine Implementation:**
  $$\text{Gross Pay} = \frac{\text{Base Monthly Salary}}{\text{Standard Days (30)}} \times \text{Payable Days}$$
  $$\text{Basic Wage} = \text{Gross Pay} \times 50\% \quad (\text{Code on Wages Statutory Floor})$$
- **Code Reference:** `src/lib/payroll.ts` line 15 (`basic_percentage: 50`).

### 1.2 Employees' Provident Funds & Miscellaneous Provisions Act, 1952 (EPF)
- **Wage Ceiling:** ₹15,000 per month basic wage for mandatory statutory coverage.
- **Contribution Rates:**
  - **Employee:** 12% of basic wage.
  - **Employer:** 12% of basic wage split into:
    - 8.33% to Employees' Pension Scheme (EPS) capped at ₹1,250/month (8.33% of ₹15,000).
    - 3.67% to EPF.
    - 0.50% to EDLI (Employees' Deposit-Linked Insurance).
    - 0.50% EPF Administrative Charges.
- **Monthly Capping:**
  - When `is_pf_capped = true`: PF contribution is capped at $12\% \times \min(\text{Basic Wage}, ₹15,000) = ₹1,800$.
  - When `is_pf_capped = false` (Voluntary / Uncapped): PF is $12\% \times \text{Basic Wage}$.
- **Mandatory Identifier:** 12-digit Universal Account Number (UAN), validated via regex `^\d{12}$`.

### 1.3 Employees' State Insurance Act, 1948 (ESI)
- **Statutory Threshold:** Gross monthly wage $\le ₹21,000$. Employees earning more than ₹21,000 in a wage period are exempt.
- **Contribution Rates:**
  - **Employee:** 0.75% of Gross Pay.
  - **Employer:** 3.25% of Gross Pay.
- **Formula:**
  $$\text{ESI} = \begin{cases} 0.75\% \times \text{Gross Pay} & \text{if Gross Pay} \le ₹21,000 \text{ and is\_esi\_eligible} \\ 0 & \text{otherwise} \end{cases}$$
- **Mandatory Identifier:** 17-digit Insurance Person (IP) Number, validated via regex `^\d{17}$`.

### 1.4 State Professional Tax (PT) — Karnataka Baseline
- **Governing Law:** Karnataka Tax on Professions, Trades, Callings and Employments Act, 1976.
- **Statutory Slab:**
  - Gross monthly salary $< ₹15,000$: **₹0**
  - Gross monthly salary $\ge ₹15,000$: **₹200** per month.
- **Code Reference:** `src/lib/payroll.ts` lines 53-54 (`pt_amount: 200`, `pt_threshold_gross: 15000`).

### 1.5 Income Tax Act, 1961 (Section 192 & Section 115BAC)
- **TDS Computation:** Monthly tax deducted at source under Section 192 based on annualized projected taxable income.
- **Dual Regimes (FY 2025-26 / AY 2026-27):**
  - **New Regime (Default under Section 115BAC):**
    - Standard Deduction: **₹75,000** (Budget 2025).
    - Section 87A Rebate: Full rebate up to taxable income of ₹12,00,000 (maximum rebate ₹60,000).
    - Slabs:
      * ₹0 to ₹4,00,000: **0%**
      * ₹4,00,001 to ₹8,00,000: **5%**
      * ₹8,00,001 to ₹12,00,000: **10%**
      * ₹12,00,001 to ₹16,00,000: **15%**
      * ₹16,00,001 to ₹20,00,000: **20%**
      * ₹20,00,001 to ₹24,00,000: **25%**
      * Above ₹24,00,000: **30%**
  - **Old Regime:**
    - Standard Deduction: **₹50,000**.
    - Section 87A Rebate: Up to ₹5,00,000 (maximum rebate ₹12,500).
    - Exemptions & Deductions: Section 80C (up to ₹1,50,000), Section 80D (Mediclaim), Section 24(b) (Home loan interest up to ₹2,00,000), HRA Exemption (min of actual HRA, rent - 10% basic, 40%/50% basic).
    - Slabs:
      * ₹0 to ₹2,50,000: **0%**
      * ₹2,50,001 to ₹5,00,000: **5%**
      * ₹5,00,001 to ₹10,00,000: **20%**
      * Above ₹10,00,000: **30%**
  - **Surcharge & Cess:** Health and Education Cess at 4% on tax after rebate across all brackets; statutory progressive surcharge above ₹50L.
- **Mandatory Identifier:** Permanent Account Number (PAN), validated via regex `^[A-Z]{5}[0-9]{4}[A-Z]$`.

---

## 2. Mandatory Employee Master Data Matrix

| Field | Statutory Basis | Format / Constraints | DB Storage |
| :--- | :--- | :--- | :--- |
| **Legal Full Name** | IT Act, EPF, ESI | Matches PAN/Aadhaar exactly | `employees.full_name` |
| **Date of Birth** | EPF, ESI (pension/retirement age) | `YYYY-MM-DD` | `employees.date_of_birth` |
| **Gender** | ESI, Maternity Benefit Act | Enum: `male`, `female`, `other` | `employees.gender` |
| **PAN** | IT Act Section 139A | 10 chars: `^[A-Z]{5}[0-9]{4}[A-Z]$` | `employees.pan_number` (Unique) |
| **UAN** | EPF & MP Act 1952 | 12 digits: `^\d{12}$` | `employees.uan_number` (Unique) |
| **ESI IP Number** | ESI Act 1948 | 17 digits: `^\d{17}$` | `employees.esi_number` (Unique) |
| **Bank Account & IFSC** | Payment of Wages Act | Account number + 11-char IFSC code | `employees.bank_account_number`, `bank_ifsc` |
| **Current & Permanent Address** | Shops & Est., IT Act | Text address block | `employees.current_address`, `permanent_address` |
| **Date of Joining (DOJ)** | All labor laws | `YYYY-MM-DD` | `employees.date_of_joining` |
| **Exit Date & Reason** | EPF Form 10, Gratuity Act | `YYYY-MM-DD` + exit reason enum | `employees.date_of_exit`, `exit_reason` |
| **Tax Regime** | IT Act Section 115BAC | Enum: `'new'`, `'old'` | `employees.tax_regime` |
| **PF Capping** | EPF Ceiling Scheme | Boolean: `is_pf_capped` | `employees.is_pf_capped` |
| **ESI Eligibility** | ESI Wage Threshold | Boolean: `is_esi_eligible` | `employees.is_esi_eligible` |

---

## 3. Statutory Record Retention Schedules & DPDP Act 2023

### 3.1 Retention Schedules
1. **Income Tax Act, 1961 (Section 44AA & 149):**
   - Payroll registers, salary slips, Form 16, Form 24Q quarterly returns, and proof of investment documents must be preserved for **7 financial years** from the end of the relevant assessment year.
2. **EPF & MP Act, 1952 (Para 36A & Schedule):**
   - Contribution cards (Form 3A/6A), ECR files, payment challans, and inspection notebooks must be retained for **8 years**.
3. **ESI Act, 1948 (Regulation 32):**
   - Wage registers and inspection books must be preserved for **5 years** from the date of the last entry.
4. **Code on Wages, 2019 / Payment of Wages Act:**
   - Register of wages, fines, and deductions must be retained for **3 to 8 years** depending on the state rules.
5. **Master Data Archival Standard for KIRO System:**
   - System standard mandates **8-year retention lock** (`2920 days`) for finalized payroll runs, payslips, and audit logs. Deletions before statutory expiration are rejected by database triggers.

### 3.2 Digital Personal Data Protection Act, 2023 (DPDP) Compliance
- **Legitimate Uses in Employment:** Section 7(i) permits processing employee personal data without explicit per-task consent for purposes of employment and statutory benefit administration.
- **Data Minimization:** Collection of financial, demographic, and identity data is strictly bounded to statutory payroll and tax compliance.
- **Access Control & Defense-in-Depth:**
  - Client grants on direct employee columns (`pan_number`, `uan_number`, `bank_account_number`) are revoked.
  - Access is mediated via server functions (`getEmployeeMasterData`, `exportEmployeeDossier`) protected by `requireHr` or strict self-service row ownership.
  - UI renders masked values (e.g. `XXXX-XXXX-1234` for bank accounts, `•••••1234F` for PAN) to prevent shoulder-surfing.
- **Data Subject Rights:**
  - **Right of Access & Correction:** Supported via Employee Self-Service profile and Dossier Export.
  - **Right to Erasure:** Bounded by statutory retention obligations. While active account de-provisioning archives login credentials, underlying financial audit trails remain immutable until the 8-year statutory window lapses.

---

## 4. Statutory Reporting & Return Outputs

The employee master and payroll execution engines feed four mandatory statutory return formats:
1. **EPFO Electronic Challan cum Return (ECR):**
   - Delimiter-separated (`#~#`) text file containing UAN, Member Name, Gross Wages, EPF Wages, EPS Wages, EDLI Wages, EE Share, ER Share, EPS Share, and Non-Contributory Days (NCP).
2. **ESIC Monthly Return:**
   - Standard CSV with IP Number, IP Name, Number of Days Worked, Total Monthly Wages, and IP Contribution (0.75%).
3. **Professional Tax Form 5:**
   - State-mandated return listing gross salary distribution by PT slab and total deductions remitted.
4. **Income Tax Form 24Q (Quarterly TDS Return):**
   - Annexure I (deductee-wise details with PAN, tax deducted, date of deduction) and Annexure II (annual salary breakup and chapter VI-A deductions in Q4).

---

## 5. Schema Alignment Status

All statutory fields and audit controls synthesized above are verified and codified in:
- `supabase/migrations/0048_employee_master_data_expansion.sql`
- `src/lib/payroll.ts` (statutory deductions math)
- `src/lib/tax.ts` (FY 2025-26 New/Old regime tax engines)
- `src/lib/payroll-reports.ts` (statutory return format builders)
