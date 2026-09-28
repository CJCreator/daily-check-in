# Research Findings: Form 16 Structure and Required Fields for TDS Compliance

## Sources

- CBDT Circular No. 04/2013 dated 17 April 2013 — Issue of TDS certificate in Form 16 (on or after 01.04.2012)
- CBDT Notification No. 11/2013 dated 19.02.2013 — Substituted Form 16 with two parts (Part A + Part B Annexure)
- CBDT Notification No. 36/2019 dated 12.04.2019 — Revised Part B (Annexure) of Form 16 and Annexure II of Form 24Q
- CBDT Notification No. 15/2021 dated 11.03.2021 — Further amendments to Form 12BA, Part B of Form 16, Annexure II of Form 24Q
- TRACES Portal (https://www.tdscpc.gov.in) — Electronic generation/download of Part A (and Part B as of FY 2018-19)
- Income-tax Act, 1961 — Section 192 (TDS on salaries), Section 203 (certificate), Rule 31
- Income-tax (Fourth Amendment) Rules, 2019 — Form 12BA perquisites statement
- https://www.incometaxindia.gov.in — Official portal
- Income Tax Department Form 26AS guidance

---

## 1. Overview

**Form 16** is the annual TDS certificate issued by employers (deductors) to salaried employees (deductees) under Section 203 of the Income-tax Act, 1961, read with Rule 31(1)(a). It certifies that tax has been deducted at source on salary income and deposited with the Central Government.

**Key compliance dates:**

- Due date for issuance: **15 June** following the financial year (Rule 31(3))
- Financial year: April 1 – March 31 (e.g., FY 2025-26 → AY 2026-27)
- Part A is generated/downloaded from the **TRACES** portal after the employer files Form 24Q for all four quarters
- Penalty for non-issuance: ₹100 per day per employee (Section 272A(2)(g)) [reduced to ₹500/day under newer regimes]

**Important transition note (FY 2026-27 onward):**
Form 16 is being replaced by **Form 130** under the Income-tax Act, 2025. Form 130 has three parts (Part A, Part B, Part C) and two annexures. However, for FY 2025-26 and earlier, Form 16 (two parts) remains the current requirement.

---

## 2. Form 16 — Two Parts

| Part                  | Source                                                   | Content Focus                                                                  | Authentication                                           |
| --------------------- | -------------------------------------------------------- | ------------------------------------------------------------------------------ | -------------------------------------------------------- |
| **Part A**            | TRACES portal (employer downloads)                       | Details of tax deducted and deposited                                          | TRACES digital signature + unique TDS certificate number |
| **Part B (Annexure)** | Employer-prepared (or TRACES-generated since FY 2018-19) | Details of income: salary, allowances, exemptions, deductions, tax computation | Employer's authorised signatory (manual or DSC)          |

### Notes on issuance for multiple employers:

- If an employee works for **one employer** during the FY: that employer issues Part A covering all four quarters and Part B.
- If an employee works for **multiple employers**: each employer issues **Part A** for their employment period; **Part B** may be issued by each employer or by the last employer (at the employee's option).
- Part A carries a **unique TDS certificate number** (mandatory for validity under Circular 04/2013 §3.2).

---

## 3. Part A — Summary of TDS (Tax Deducted and Deposited)

Part A contains the **employer and employee identification details** plus a **quarterly summary of tax deducted and deposited**. This is generated from the TRACES portal using the employer's Form 24Q quarterly TDS returns. It cannot be generated until all four quarters of Form 24Q are filed (especially Q4 for the period ending 31 March).

### Fields/sections in Part A:

| #                                      | Field                                           | Notes                                                                |
| -------------------------------------- | ----------------------------------------------- | -------------------------------------------------------------------- |
| **Employer details**                   |
| A1                                     | Name and address of the employer                | From company_profile                                                 |
| A2                                     | PAN of the deductor (employer)                  | `company_profile.pan`                                                |
| A3                                     | TAN of the deductor (employer)                  | **MISSING** in current system — `company_profile` has PAN but no TAN |
| A4                                     | CIT (TDS) address                               | Commissioner of Income-tax (TDS) jurisdiction                        |
| **Employee details**                   |
| A5                                     | Name and address of the employee                | From `employees` table                                               |
| A6                                     | PAN of the employee                             | `employees.pan` ✓                                                    |
| A7                                     | Employee Reference No.                          | `employees.employee_code` ✓                                          |
| **Employment period**                  |
| A8                                     | Period with employer — From date                | `employees.join_date` ✓                                              |
| A9                                     | Period with employer — To date                  | `employees.exit_date` / `last_working_day` ✓                         |
| **Assessment info**                    |
| A10                                    | Financial Year (FY)                             | Derived from payroll run period                                      |
| A11                                    | Assessment Year (AY)                            | FY + 1 (e.g., FY 2025-26 → AY 2026-27)                               |
| **Quarterly summary**                  |
| A12                                    | Quarter(s) and periods                          | Q1 (Apr–Jun), Q2 (Jul–Sep), Q3 (Oct–Dec), Q4 (Jan–Mar)               |
| A13                                    | Amount paid/credited (per quarter)              | Cumulative from payslips — `gross_pay` sums per quarter ✓            |
| A14                                    | Amount of tax deducted (per quarter)            | Cumulative TDS — `deduction_tds` sums per quarter ✓                  |
| A15                                    | Amount of tax deposited/remitted (per quarter)  | Same as deducted (must match Form 26AS)                              |
| A16                                    | Receipt number of TDS statement (Form 24Q)      | Generated upon Form 24Q filing — **external system**                 |
| **Tax deposit details (Item I or II)** |
| A17                                    | BSR Code of the Bank                            | Bank Serial Number — external (TRACES)                               |
| A18                                    | Branch name                                     | External                                                             |
| A19                                    | Challan Serial Number                           | External                                                             |
| A20                                    | Challan Identification Number (CIN)             | External                                                             |
| A21                                    | Date of tax deposit                             | External                                                             |
| A22                                    | Status of matching with OLTAS                   | Automatic from TRACES                                                |
| **Certificate-level**                  |
| A23                                    | Certificate Number                              | Unique TDS certificate number from TRACES                            |
| A24                                    | Declaration by person responsible for deduction | Certification statement                                              |
| A25                                    | Signature of person responsible for deduction   | Manual/DSC                                                           |
| A26                                    | Designation and full name of signatory          | `company_profile.signatory_name` / `signatory_designation` ✓         |

**What the current system already provides for Part A:**

- Employer name, address (company_profile) ✓
- Employer PAN (company_profile.pan) ✓
- Employer signatory name/designation ✓
- Employee name, PAN, employee_code ✓
- Employment period (join_date, exit_date/last_working_day) ✓
- Quarterly TDS deducted (deduction_tds from payslips) ✓

**What the current system is MISSING for Part A:**

- Employer TAN — **no TAN field exists** in `company_profile`. This is a critical missing field.
- BSR Code, Challan Serial Number, CIN, deposit date — these come from the Form 24Q/TRACES filing process and are external to the payroll calculation engine.

---

## 4. Part B (Annexure) — Details of Salary and Tax Computation

Part B is the **salary and tax computation** annexure. As of the 2019 amendments (Notification 36/2019), Part B is also generated from TRACES (after Form 24Q Q4 is filed with Annexure II), but the employer fills in certain fields manually (specifically items 2(f) and 10(k) in the notified numbering).

Part B follows the statutory order of income computation under the Income-tax Act. It also records whether the employee is taxed under the **old regime** (Sections 80C, 80D, 80E, etc.) or the **new regime** (Section 115BAC).

### Fields/sections in Part B (per Notification 36/2019 / 15/2021 format):

#### **Section 0: Regime Election**

| Field | Notes                                                                    |
| ----- | ------------------------------------------------------------------------ |
| B0    | Whether opting for taxation under Section 115BAC (new regime) — [YES/NO] | **MISSING** in current system — no `tax_regime` or election column on employees |

#### **Section 1: Gross Salary**

| Item | Description                                                      | Current System                                                                                                                                                                          |
| ---- | ---------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1(a) | Salary as per provisions contained in Section 17(1)              | `gross_pay` includes this (basic + allowances). However, current `gross_pay` = base_salary prorated; no explicit breakdown into "salary under 17(1)" separately. Partially available ✓~ |
| 1(b) | Value of perquisites under Section 17(2) (as per Form 12BA)      | **MISSING** — no perquisite tracking. Form 12BA must be issued when salary > ₹1.5 lakh                                                                                                  |
| 1(c) | Profits in lieu of salary under Section 17(3) (as per Form 12BA) | **MISSING** — no tracking of termination payments, leave encashment, etc.                                                                                                               |
| 1(d) | Total                                                            | Computed = 1(a) + 1(b) + 1(c)                                                                                                                                                           |
| 1(e) | Reported total amount of salary received from other employer(s)  | **MISSING** — no multi-employer tracking                                                                                                                                                |

#### **Section 2: Allowances Exempt Under Section 10**

| Item | Description                                                       | Current System                                                                                                                                                                                           |
| ---- | ----------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2(a) | Travel concession or assistance under Section 10(5) (LTA)         | **MISSING**                                                                                                                                                                                              |
| 2(b) | Death-cum-retirement gratuity under Section 10(10)                | **MISSING**                                                                                                                                                                                              |
| 2(c) | Commuted value of pension under Section 10(10A)                   | **MISSING**                                                                                                                                                                                              |
| 2(d) | Cash equivalent of leave salary encashment under Section 10(10AA) | **MISSING**                                                                                                                                                                                              |
| 2(e) | House rent allowance under Section 10(13A)                        | **PARTIAL** — `hra` is computed but the exemption calculation (lowest of: actual HRA, 50%/40% of basic+DA, rent paid minus 10% of basic+DA) is NOT implemented. No rent receipt/landlord PAN collection. |
| 2(f) | Amount of any other exemption under Section 10 (clause-by-clause) | **MISSING** — free meals, transport allowance, etc.                                                                                                                                                      |
| 2(g) | Total amount of any other exemption under Section 10              | Computed                                                                                                                                                                                                 |
| 2(h) | Total exemption claimed under Section 10                          | Computed = 2(a)+2(b)+2(c)+2(d)+2(e)+2(g)                                                                                                                                                                 |

#### **Section 3: Income From Current Employer**

| Item | Description                        | Formula     |
| ---- | ---------------------------------- | ----------- |
| 3    | Total salary from current employer | 1(d) − 2(h) |

#### **Section 4: Deductions Under Section 16**

| Item | Description                                                | Current System                                                                                |
| ---- | ---------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| 4(a) | Standard deduction under Section 16(ia)                    | **MISSING** — currently not applied. FY 2025-26: ₹75,000 (new regime) or ₹50,000 (old regime) |
| 4(b) | Entertainment allowance under Section 16(ii)               | **MISSING**                                                                                   |
| 4(c) | Tax on employment / Professional Tax under Section 16(iii) | Available as `deduction_pt` ✓ (via `pt_slabs` or `pt_amount`)                                 |
| 5    | Total deductions under Section 16                          | Computed = 4(a)+4(b)+4(c)                                                                     |

#### **Section 5: Income Chargeable Under the Head "Salaries"**

| Item | Description                        | Formula        |
| ---- | ---------------------------------- | -------------- |
| 6    | Income chargeable under "Salaries" | (3) + 1(e) − 5 |

#### **Section 7: Other Income Reported by Employee**

| Item | Description                                                | Current System                                                            |
| ---- | ---------------------------------------------------------- | ------------------------------------------------------------------------- |
| 7(a) | Income (or loss) from house property under Section 192(2B) | **MISSING** — no house property income tracking; no lender PAN collection |
| 7(b) | Income under Other Sources under Section 192(2B)           | **MISSING**                                                               |
| 8    | Total other income reported                                | Computed = 7(a)+7(b)                                                      |

#### **Section 9: Gross Total Income**

| Item | Formula            |
| ---- | ------------------ |
| 9    | Gross total income | 6 + 8 |

#### **Section 10: Deductions Under Chapter VI-A**

| Item  | Description                                        | Limit                          | Current System |
| ----- | -------------------------------------------------- | ------------------------------ | -------------- |
| 10(a) | Section 80C — Life insurance, PPF, EPF, ELSS, etc. | ₹1,50,000                      | **MISSING**    |
| 10(b) | Section 80CCC — Pension fund contributions         | ₹1,50,000 (shared with 80C)    | **MISSING**    |
| 10(c) | Section 80CCD(1) — NPS employee contribution       | ₹1,50,000 (within 80C ceiling) | **MISSING**    |
| 10(d) | Total under 80C/80CCC/80CCD(1)                     | ₹1,50,000 aggregate            | Computed       |
| 10(e) | Section 80CCD(1B) — Additional NPS contribution    | ₹50,000                        | **MISSING**    |
| 10(f) | Section 80CCD(2) — Employer NPS contribution       | 14% of salary                  | **MISSING**    |
| 10(g) | Section 80D — Health insurance premium             | ₹25K (₹50K senior)             | **MISSING**    |
| 10(h) | Section 80E — Higher education loan interest       | No limit                       | **MISSING**    |
| 10(i) | Section 80G — Donations to charities               | Based on qualifying amount     | **MISSING**    |
| 10(j) | Section 80TTA — Interest on savings account        | ₹10,000                        | **MISSING**    |
| 10(k) | Any other provision of Chapter VI-A                | As applicable                  | **MISSING**    |
| 10(I) | Total of other provisions                          | Computed                       |                |
| 11    | Aggregate of deductible amount under Chapter VI-A  | Sum of 10(a)–10(k)             | Computed       |

#### **Section 12: Taxable Income**

| Item | Formula              |
| ---- | -------------------- |
| 12   | Total taxable income | 9 − 11 |

#### **Section 13-19: Tax Computation**

| Item | Description                                      | Current System                                                                                                              |
| ---- | ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------- |
| 13   | Income-tax on total income                       | **MISSING** — computed using old regime slabs only, not parameterized                                                       |
| 14   | Rebate under Section 87A                         | **MISSING** — (up to ₹7,00,000 taxable income → up to ₹25,000 rebate for old regime)                                        |
| 15   | Surcharge, wherever applicable                   | **MISSING** — (>₹50 lakh: 10%; >₹1 crore: 15%; >₹2 crore: 25%; >₹5 crore: 35% for old regime; different thresholds for new) |
| 16   | Health and education cess                        | **MISSING** — 4% of (tax + surcharge)                                                                                       |
| 17   | Tax payable                                      | 13 + 15 + 16 − 14                                                                                                           |
| 18   | Relief under Section 89 (arbitrary/advanced tax) | **MISSING**                                                                                                                 |
| 19   | Net tax payable                                  | 17 − 18                                                                                                                     |

#### **Verification**

| Item | Description                                                    |
| ---- | -------------------------------------------------------------- |
| V1   | Place, date, and signature of person responsible for deduction |
| V2   | Designation and full name of signatory                         |

---

## 5. Form 12BA — Perquisites Statement

Form 12BA (now Form 123 under the 2025 Act) is a **separate statement** required by employers when the employee's salary exceeds **₹1,50,000 per annum** (perquisites apply only above this threshold). It details the nature and value of perquisites under Section 17(2) and profits in lieu of salary under Section 17(3). The perquisite value from Form 12BA flows into **Part B, item 1(b)** and **1(c)**.

### Form 12BA fields:

| Field | Description                                                                             |
| ----- | --------------------------------------------------------------------------------------- |
| 1     | Name and address of employer                                                            |
| 2     | TAN of employer                                                                         |
| 3     | TDS Assessment Range                                                                    |
| 4     | Name, designation, PAN/Aadhaar of employee                                              |
| 5     | Whether employee is a director/substantial interest holder                              |
| 6     | Income under "Salaries" (excluding perquisites)                                         |
| 7     | Financial year                                                                          |
| 8     | Valuation of perquisites                                                                |
| —     | Table of perquisite types with: value as per rules, amount recovered, chargeable amount |

### Perquisite types listed in Form 12BA (Section 17(2)):

1. Accommodation (rent-free or concessional rent)
2. Cars / other automotive
3. Sweeper, gardener, watchman, or personal attendant
4. Gas, electricity, water
5. Interest-free or concessional loans
6. Holiday expenses
7. Free or concessional travel
8. Free meals
9. Free education
10. Gifts, vouchers, etc.
11. Credit card expenses
12. Club expenses
13. Use of movable assets
14. Transfer of assets
15. Any other benefit/amenity/service/privilege
16. Stock options (employee stock option / ESOP)
17. Other benefits or amenities
18. Employer contributions to funds/schemes taxable under Section 17(2)(vii)
19. Annual accretion to employee's fund/scheme account (Section 17(2)(viia))
20. Total value of perquisites
21. Total value of profits in lieu of salary (Section 17(3))

### Form 12BA fields (Section 9):

| Field | Description                                                     |
| ----- | --------------------------------------------------------------- |
| 9(a)  | Tax deducted under Section 192(1)                               |
| 9(b)  | Tax paid by employer on employee's behalf under Section 192(1A) |
| 9(c)  | Total tax paid                                                  |
| 9(d)  | Date of payment into government treasury                        |

**Current system status:** No perquisite tracking at all. The `computePayslip()` function only computes `gross_pay = base_salary prorated`, `basic_wage`, `hra`, and `special_allowance`. Perquisites would need a new data model.

---

## 6. Form 24Q Annexure II — Source Data for Part B

Form 24Q is the **quarterly TDS return** for salary deposits. The Q4 filing must include **Annexure II**, which contains the detailed salary computation that becomes the basis for Part B of Form 16. This is the data the employer must report.

### Annexure II fields (mapped to Form 16 Part B items):

| Column | Form 16 Part B Item | Description                                                  |
| ------ | ------------------- | ------------------------------------------------------------ |
| 331    | —                   | PAN of employee                                              |
| 332    | —                   | Name of employee                                             |
| 333    | —                   | Deductee type (Senior Citizen, Super Senior Citizen, Others) |
| 334    | A8/A9               | Employment period (From–To)                                  |
| 335    | B1(a)               | Gross salary under Section 17(1)                             |
| 336    | B1(b)               | Value of perquisites under 17(2)                             |
| 337    | B1(c)               | Profits in lieu of salary under 17(3)                        |
| 338    | B1(d)               | Total gross salary                                           |
| 339    | B1(e)               | Salary from other employers                                  |
| 340    | B2(a)               | Travel concession/assistance under 10(5)                     |
| 341    | B2(b)               | Gratuity under 10(10)                                        |
| 342    | B2(c)               | Commuted pension under 10(10A)                               |
| 343    | B2(d)               | Leave salary encashment under 10(10AA)                       |
| 344    | B2(e)               | HRA under 10(13A)                                            |
| 345    | B2(f)               | PAN of landlord (if HRA exemption claimed, rent > ₹1L)       |
| 346    | B2(f)               | Other exemptions under Section 10                            |
| 347    | B2(h)               | Total exemptions under Section 10                            |
| 348    | B4(a)               | Total deduction under 16(ia) (Standard deduction)            |
| 349    | B4(b)               | Total deduction under 16(ii) (Entertainment allowance)       |
| 350    | B4(c)               | Total deduction under 16(iii) (Professional tax)             |
| 351    | —                   | Income chargeable under "Salaries"                           |
| 352    | B7(a)               | Income/loss from house property (Section 192(2B))            |
| —      | B7(a)               | PAN of lender (housing loan, if not from bank/FI/employer)   |
| 353    | B7(b)               | Income from other sources (Section 192(2B))                  |
| 354    | B8                  | Total other income                                           |
| 355    | B9                  | Gross total income                                           |
| 356    | B10(a)              | Deduction under 80C (PF, PPF, ELSS, insurance, etc.)         |
| 357    | B10(b)              | Deduction under 80CCC                                        |
| 358    | B10(c)              | Deduction under 80CCD(1)                                     |
| 359    | B10(e)              | Deduction under 80CCD(1B)                                    |
| 360    | B10(f)              | Deduction under 80CCD(2) (employer NPS)                      |
| 361    | B10(g)              | Deduction under 80D (health insurance)                       |
| 362    | B10(h)              | Deduction under 80E (education loan)                         |
| 363    | B10(i)              | Deduction under 80G (donations)                              |
| 364    | B10(j)              | Deduction under 80TTA (savings interest)                     |
| 365    | B10(k)              | Other Chapter VI-A deductions                                |
| 366    | B11                 | Total deductible under Chapter VI-A                          |
| 367    | B12                 | Total taxable income                                         |
| 368    | B13                 | Income-tax on total income                                   |
| 369    | B14                 | Rebate under 87A                                             |
| 370    | B15                 | Surcharge                                                    |
| 371    | B16                 | Health and education cess                                    |
| 372    | B18                 | Relief under 89                                              |
| 373    | B19                 | Net tax payable                                              |
| 374    | —                   | Total TDS by current employer (annual aggregate)             |
| 375    | B1(e)               | TDS by other employers                                       |
| 376    | —                   | Total TDS for the year                                       |

---

## 7. Data Mapping: Form 16 Requirements vs. Current Payroll System

### Already Available in the System

| Form 16 Field                                                 | System Source                                                                   | Status                                   |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------- | ---------------------------------------- |
| Employer name, address (Part A A1, Part B header)             | `company_profile.legal_name, address_line1/2, city, state, pincode, gstin, cin` | ✓ Available                              |
| Employer PAN (Part A A2)                                      | `company_profile.pan`                                                           | ✓ Available                              |
| Employer signatory name & designation (Part A A26, Part B V2) | `company_profile.signatory_name, signatory_designation`                         | ✓ Available                              |
| Employee name (Part A A5, Part B header)                      | `employees.name`                                                                | ✓ Available                              |
| Employee PAN (Part A A6)                                      | `employees.pan`                                                                 | ✓ Available                              |
| Employee Reference No. (Part A A7)                            | `employees.employee_code`                                                       | ✓ Available                              |
| Employment period From/To (Part A A8/A9)                      | `employees.join_date, exit_date, last_working_day`                              | ✓ Available                              |
| Basic wage                                                    | `computePayslip()` → `basic_wage` (gross × basic_percentage)                    | ✓ Computed                               |
| HRA amount                                                    | `computePayslip()` → `hra` (basic_wage × hra_percentage)                        | ✓ Computed (but exemption calc missing)  |
| Special allowance                                             | `computePayslip()` → `special_allowance`                                        | ✓ Computed                               |
| Gross pay                                                     | `computePayslip()` → `gross_pay`                                                | ✓ Computed (prorated)                    |
| TDS deducted (per month)                                      | `computePayslip()` → `deduction_tds` (from `employees.monthly_tds`)             | ✓ Available (flat monthly, per ADR 0001) |
| Professional Tax                                              | `computePayslip()` → `deduction_pt` (pt_slabs or pt_amount)                     | ✓ Available                              |
| PF deduction                                                  | `computePayslip()` → `deduction_pf` (12% of basic, capped)                      | ✓ Available                              |
| ESI deduction                                                 | `computePayslip()` → `deduction_esi` (0.75% of gross ≤ ₹21,000)                 | ✓ Available                              |
| Net pay                                                       | `computePayslip()` → `net_pay`                                                  | ✓ Available                              |
| Period start/end                                              | `payroll_runs.period_start, period_end`                                         | ✓ Available                              |

### Missing / Not Yet Implemented

| Form 16 Field                                                    | System Source  | Status       | Notes                                                                                                  |
| ---------------------------------------------------------------- | -------------- | ------------ | ------------------------------------------------------------------------------------------------------ |
| Employer TAN (Part A A3)                                         | —              | ✗ MISSING    | Critical: must be added to `company_profile` table. TAN is required in Part A and for Form 24Q filing. |
| Regime election (Part B B0)                                      | —              | ✗ MISSING    | No `tax_regime` field on `employees`. See issue 05-tax-regime-election-model.md.                       |
| Salary under Section 17(1) (Part B 1(a))                         | `gross_pay`    | Partial      | `gross_pay` is prorated base+allowances, but Form 16 needs annual total per regime basis.              |
| Perquisites under Section 17(2) (Part B 1(b))                    | —              | ✗ MISSING    | No perquisite tracking. Form 12BA must be issued when salary > ₹1.5L.                                  |
| Profits in lieu of salary under 17(3) (Part B 1(c))              | —              | ✗ MISSING    | No termination/separation payment tracking.                                                            |
| Salary from other employers (Part B 1(e))                        | —              | ✗ MISSING    | Only one employer context per payroll run.                                                             |
| HRA exemption under Section 10(13A) (Part B 2(e))                | `hra` computed | ✗ Incomplete | HRA exemption formula not implemented (no rent receipt / landlord PAN collection, no 10% calculation)  |
| LTA exemption under 10(5) (Part B 2(a))                          | —              | ✗ MISSING    | No travel allowance tracking.                                                                          |
| Gratuity exemption under 10(10) (Part B 2(b))                    | —              | ✗ MISSING    |                                                                                                        |
| Commuted pension under 10(10A) (Part B 2(c))                     | —              | ✗ MISSING    |                                                                                                        |
| Leave salary encashment under 10(10AA) (Part B 2(d))             | —              | ✗ MISSING    |                                                                                                        |
| Other Section 10 exemptions (Part B 2(f))                        | —              | ✗ MISSING    | Free meals, transport allowance, etc.                                                                  |
| Standard deduction under 16(ia) (Part B 4(a))                    | —              | ✗ MISSING    | ₹75,000 (new regime) / ₹50,000 (old regime) for FY 2025-26                                             |
| Entertainment allowance under 16(ii) (Part B 4(b))               | —              | ✗ MISSING    |                                                                                                        |
| Other income — House Property (Part B 7(a))                      | —              | ✗ MISSING    | Requires Form 12BB declaration, home loan interest, lender PAN                                         |
| Other income — Other Sources (Part B 7(b))                       | —              | ✗ MISSING    | Bank interest, etc.                                                                                    |
| Chapter VI-A deductions — 80C (Part B 10(a))                     | —              | ✗ MISSING    | PPF, ELSS, life insurance, PF, home loan principal — requires employee declarations                    |
| Chapter VI-A — 80CCC (Part B 10(b))                              | —              | ✗ MISSING    |                                                                                                        |
| Chapter VI-A — 80CCD(1) (Part B 10(c))                           | —              | ✗ MISSING    | NPS employee contribution                                                                              |
| Chapter VI-A — 80CCD(1B) (Part B 10(e))                          | —              | ✗ MISSING    | Additional NPS (₹50,000)                                                                               |
| Chapter VI-A — 80CCD(2) (Part B 10(f))                           | —              | ✗ MISSING    | Employer NPS contribution                                                                              |
| Chapter VI-A — 80D (Part B 10(g))                                | —              | ✗ MISSING    | Health insurance premium                                                                               |
| Chapter VI-A — 80E (Part B 10(h))                                | —              | ✗ MISSING    | Education loan interest                                                                                |
| Chapter VI-A — 80G (Part B 10(i))                                | —              | ✗ MISSING    | Charitable donations                                                                                   |
| Chapter VI-A — 80TTA (Part B 10(j))                              | —              | ✗ MISSING    | Savings account interest                                                                               |
| Tax on total income (Part B 13)                                  | —              | ✗ MISSING    | Tax slab computation not implemented                                                                   |
| Rebate under 87A (Part B 14)                                     | —              | ✗ MISSING    |                                                                                                        |
| Surcharge (Part B 15)                                            | —              | ✗ MISSING    |                                                                                                        |
| Health & Education cess 4% (Part B 16)                           | —              | ✗ MISSING    |                                                                                                        |
| Relief under Section 89 (Part B 18)                              | —              | ✗ MISSING    | Arrears/salary advance                                                                                 |
| PAN of landlord (Part B 2(f) / Annexure II col 345)              | —              | ✗ MISSING    |                                                                                                        |
| PAN of lender (Part B 7(a) / Annexure II col 353)                | —              | ✗ MISSING    |                                                                                                        |
| Tax deposit details — BSR code, CIN, challan (Part A items I/II) | —              | External     | From Form 24Q/TRACES, not in payroll engine                                                            |
| Form 24Q receipt numbers (Part A A16)                            | —              | External     | From TRACES                                                                                            |
| TDS by other employers (Part B 1(e), line 375)                   | —              | ✗ MISSING    |                                                                                                        |
| Form 12BA perquisite breakdown (when salary > ₹1.5L)             | —              | ✗ MISSING    | Separate Form 12BA required                                                                            |

---

## 8. Regime Differences and Current Values (FY 2025-26 / AY 2026-27)

| Item                                     | Old Regime                                     | New Regime (Section 115BAC)                    |
| ---------------------------------------- | ---------------------------------------------- | ---------------------------------------------- |
| Standard deduction                       | ₹50,000                                        | ₹75,000                                        |
| HRA exemption                            | Available                                      | Not available (most salaried)                  |
| LTA                                      | Available                                      | Not available                                  |
| Chapter VI-A deductions (80C, 80D, etc.) | Available                                      | Not available (except 80CCD(2) employer NPS)   |
| Tax slabs                                | Progressive (up to 30%)                        | Flatter (up to 30%)                            |
| Rebate under 87A                         | Up to ₹7,00,000 → ₹25,000 max                  | Up to ₹12,00,000 → ₹25,000 max (new regime)    |
| Surcharge thresholds                     | ₹50L (10%), ₹1Cr (15%), ₹2Cr (25%), ₹5Cr (35%) | ₹50L (10%), ₹1Cr (15%), ₹2Cr (25%), ₹5Cr (35%) |

---

## 9. Form 130 — Future Replacement (FY 2026-27 onward)

Per the Income-tax Act, 2025 (enacted 2025), **Form 130** replaces Form 16 starting the **tax year 2026-27** (AY 2027-28). Key differences:

| Aspect      | Form 16 (current)                             | Form 130 (new)                                                   |
| ----------- | --------------------------------------------- | ---------------------------------------------------------------- |
| Authority   | Section 203, IT Act 1961                      | Section 395(4), IT Act 2025                                      |
| Structure   | Part A + Part B (Annexure)                    | Part A + Part B + Part C, Annexure I + Annexure II               |
| Part A      | Employer/employee ID, TAN, PAN, quarterly TDS | Employer & employee identification                               |
| Part B      | Payment and tax summary                       | Payment and tax summary                                          |
| Part C      | —                                             | Computation (tax calculation)                                    |
| Annexure I  | —                                             | Deduction under Section 392 (salary)                             |
| Annexure II | —                                             | Senior citizen / pensioner (bank deduction under Section 393(1)) |
| Penalty     | ₹100/day                                      | ₹500/day                                                         |

The current payroll system should plan for this transition but focus implementation on Form 16 for now.

---

## 10. Summary of Implementation Gaps

The current payroll system computes payslips correctly for salary, PF, ESI, PT, and flat monthly TDS, but has **significant gaps** for Form 16 compliance:

1. **Critical (blocker):** No employer TAN field in `company_profile` — Part A is impossible without it.
2. **Critical:** No tax regime election on employees — Part B computation requires choosing old vs. new regime.
3. **High:** No employee exemption/deduction declarations (80C, 80D, 80E, 80G, 80TTA, HRA, LTA, etc.) — Part B income and tax computation cannot be produced.
4. **High:** No perquisite tracking (Section 17(2)) — Form 12BA and Part B item 1(b) cannot be populated when salary > ₹1.5L.
5. **Medium:** No income tax slab computation — Part B items 13–17 (tax, rebate, surcharge, cess, net tax payable) require a parameterized tax engine.
6. **Medium:** No YTD accumulation — Form 16 is an annual statement; payslips are monthly and Part B needs year-to-date totals (see issue 07-adr0001-reversal.md).
7. **Low:** HRA exemption formula not implemented (rent receipts, landlord PAN, 10% calculation).
8. **External:** BSR code, challan details, CIN, Form 24Q receipt numbers — these come from the TRACES portal and Form 24Q filing process, not the payroll calculation engine.

**See also:** Issue 02-tds-projection-algorithm.md (cumulative YTD TDS method), Issue 05-tax-regime-election-model.md (data model for regime/declarations), Issue 07-adr0001-reversal.md (ADR conflicts).
