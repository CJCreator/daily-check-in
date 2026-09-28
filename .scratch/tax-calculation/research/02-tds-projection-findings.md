# Research Findings: TDS Projection Algorithm (Cumulative YTD Method)

**Research ticket 02** — How Tax Deducted at Source (TDS) on salary is computed and projected on a monthly basis under the Indian Income-tax law, using the cumulative year-to-date (YTD) method.

**Scope / effective date:** The current financial year is FY 2026-27 (1 April 2026 – 31 March 2027). On 1 April 2026 the _Income-tax Act, 2025_ came into effect and replaced "Section 192" (from the Income-tax Act, 1961) with **Section 392** for salary TDS. The _substance of the algorithm is identical_; what changed is the section number and the form numbers. This document documents both so the implementation is correct regardless of which Act is cited.

---

## 1. Legal basis

### 1.1 Primary legislation

| Concept                                                          | Income-tax Act, 1961 (pre-1 Apr 2026)                                                                                                                                                                                                                                                                            | Income-tax Act, 2025 (from 1 Apr 2026)                                                                                                                                                                               |
| ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Core deduction rule                                              | **Section 192(1)**: "deduct income-tax… at the **average rate** of income-tax computed on the basis of the rates in force for the financial year… on the **estimated income** of the assessee under the head ‘Salaries’ for that financial year."                                                                | **Section 392(1)**: the payer "shall deduct income-tax… at the average rate of income-tax… on the estimated income of the assessee under the head ‘Salaries’ for that tax year."                                     |
| **Cumulative adjustment (the heart of the YTD method)**          | **Section 192(3)**: "The person responsible for making the payment… **may, at the time of making any deduction, increase or reduce the amount to be deducted**… **for the purpose of adjusting any excess or deficiency arising out of any previous deduction or failure to deduct during the financial year.**" | **Section 392(5)(c)**: the payer "may, **increase or reduce** the amount to be deducted… **for adjusting any excess or deficiency** arising out of any previous deduction or failure to deduct during the tax year." |
| Employee declares other income / house-property loss / other TDS | **Section 192(2B)**                                                                                                                                                                                                                                                                                              | **Section 392(4)(a)** (takes the particulars into account, increasing/decreasing deduction)                                                                                                                          |
| Multiple employers / job change                                  | **Section 192(2)** — employee may furnish income + TDS from other employer(s)                                                                                                                                                                                                                                    | **Section 392(4)** (same function)                                                                                                                                                                                   |
| Employer must obtain evidence of claims                          | **Section 192(2D)**                                                                                                                                                                                                                                                                                              | **Section 392(5)(b)**                                                                                                                                                                                                |
| Standard deduction, entertainment allowance, tax on employment   | **Section 16** (unchanged by the 2026 transition)                                                                                                                                                                                                                                                                | **Section 16** (same chapter/section numbering retained)                                                                                                                                                             |

> **Key takeaway:** Section 192(3) / Section 392(5)(c) is the clause that _legally authorises_ the cumulative YTD adjustment. It explicitly permits the employer to raise or lower each month’s deduction to cancel out any under- or over-deduction from prior months. Without it, "divide the annual tax by 12" would be the only permitted approach. With it, the monthly figure is a _running correction_ that converges on the projected annual liability.

### 1.2 Rules & forms (prescribed procedure)

- **Income-tax Rules, 1962 — Rule 26C** ("Furnishing of evidence of claims by employee for deduction of tax under section 192"). The employee must furnish, in the prescribed form, the _evidence or particulars_ of prescribed claims so the employer can "estimate income" / "compute tax deductible." Rule 26C(2) prescribes exactly what evidence is required for each claim type:

  | Claim                                                      | Evidence / particulars required (Rule 26C)                                                   |
  | ---------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
  | House Rent Allowance (HRA)                                 | Name, address and PAN of the landlord where aggregate rent paid in the PY exceeds ₹1,00,000. |
  | Leave Travel / LTA                                         | Evidence of expenditure incurred.                                                            |
  | Interest under "Income from house property"                | Name, address and PAN of the lender; interest certificate.                                   |
  | Deductions under Chapter VI-A (80C, 80D, 80G, 80TTA, etc.) | Evidence of investment or expenditure (proofs).                                              |

- **Form 12BB** (Rule 26C form, Income-tax Act, 1961 era) is the employee’s declaration of investment/utility claims. → renumbered **Form 124** under the Income-tax Act, 2025 (w.e.f. 1 Apr 2026).
- **Form 12B / Form 16 / Form 24Q** → renumbered **Form 130** and **Form 143** under the 2025 Act.

### 1.3 Authoritative annual guidance

- **CBDT Circular No. 03/2025** dated 20 February 2025 — _Income-tax deduction from salaries during FY 2024-25 under Section 192_. This consolidates the Finance Act 2023/2024 amendments and, _where no amendment exists, preserves Circular No. 24/2022_. Each financial year a fresh circular is issued; employers must apply the circular for the year in which the salary is paid.
- The **Form 16 (Annexure-II) computation worksheet** published with the circular is the authoritative step-by-step order of the annual tax computation (see Section 4 below).

> Source for §1–§1.3: incometaxindia.gov.in section 192 & 392 pages; indiacode.ecourtsindia.com §192; caalley.com/circular-no-03-2025.pdf; abcaus.in TDS-on-salaries-FY-2024-25 summary; mca/icaigzb Rule 26C text; financefriend.in Form-12BB explanation.

---

## 2. The algorithm — step by step

The cumulative YTD method is implemented as a _monthly recompute-and-spread_. In plain pseudocode:

```
FOR each payroll month M of the financial year (M = 1..N, N = months of service):
    1. ANNUALIZE: build the projected FULL-YEAR income as of month M
       annual_income = YTD_salary_paid + (current_monthly_gross × months_remaining_including_M) + lump_sums(M)
       // i.e. take what has actually been paid YTD, plus the expected pay for the rest of the year.
    2. EXEMPT / DEDUCT: apply the employee's declared regime & exemptions
       taxable_income = annual_income − standard_deduction − HRA_exemption − LTA − prof_tax
                        − Chapter_VIA_deductions(80C,80D,80CCD(1B),24B,80G, …) + other_income + house_property_loss
    3. SLAB: compute ANNUAL tax on taxable_income using the chosen regime's slab rates
    4. LAYER: apply 87A rebate (+ marginal relief) → surcharge → 4% Health & Education Cess → (optional) Section 89 relief
       annual_tax = slab_tax − rebate + surcharge + 4%_cess − relief_89
    5. SPREAD: this month's TDS = (annual_tax − cumulative_TDS_already_deducted) ÷ months_remaining_including_M
       // Section 192(3) authorises exactly this "adjust excess/deficiency" step.
```

The compact closed-form used by payroll libraries (e.g. FyPayrun, CORAA, CRMLeaf) is:

```
annual_income  = YTD + (monthly_gross × months_left) + lump_sums
taxable_income = annual_income − exemptions
annual_tax     = slab(taxable_income) − rebate + surcharge + 4%_cess − sec89_relief
monthly_tds    = (annual_tax − ytd_deducted) ÷ months_left
```

A second equivalent formulation (used by some systems, e.g. tdsman.com) expresses the same thing as a _target-cumulative_ method:

```
TDS_for_month_M = [annual_tax × (M / N)] − cumulative_TDS_deducted_as_of_month_(M−1)
```

Both formulations are mathematically equivalent when salary is flat; they diverge only in how they treat a mid-year salary change, and both rest on Section 192(3).

---

## 3. First month vs. subsequent months (the YTD behaviour)

### 3.1 First month (M = 1, only 1 month of income is actually known)

- `months_left = 12` (or fewer if the employee is a mid-year joiner), `ytd_deducted = 0`.
- The employer has **no YTD history**, so it *project*s the full year from the current pay rate:
  - `annual_income = monthly_gross × 12` (for a regular April–March appointment at a fixed pay), **plus** any declared bonus/arrears/perquisites, **plus** any other income / previous-employer income declared under Section 192(2B).
- Steps 2–4 produce `annual_tax`.
- `monthly_tds = annual_tax / 12` (for a 12-month service) — i.e. the very first deduction is simply the projected annual liability spread evenly. This is the **baseline** from which all later months adjust.
- If the employee is a **mid-year joiner** (say, joining in September, M=6), `months_left` = 7, and the annual projection uses `(YTD_salary + monthly_gross × 7)`. The standard deduction, basic exemption and 87A rebate are applied **once on the aggregate**, not pro-rata.

### 3.2 Subsequent months (M ≥ 2, actual YTD data exists)

- Each month the employer **re-annualises from real data**:
  - `YTD_salary` is the _actual_ gross paid to date (salary + bonus + arrears + perquisite value received to date).
  - The projection adds the _expected_ remaining pay at the current rate (or an announced future rate, if a pay revision is known).
- The annual tax is recomputed on the revised projection, then `Section 192(3)` adjustment is applied:
  - `this_month_TDS = (revised_annual_tax − total_TDS_already_deducted) ÷ months_remaining`
- **Because `ytd_deducted` grows every month, the spread term shrinks:** early months with the same projected annual tax produce a flatter TDS; a spike in projected tax (e.g. a bonus declared in month 8) is absorbed by the smaller `months_remaining` denominator — hence TDS _rises_ in the last few months when catch-up is needed.
- **When inputs are unchanged** (flat salary, no declaration change, no bonus): the projected annual tax is identical every month, and the formula yields a _constant_ monthly TDS — this is the "flat" case most employees expect.
- **When inputs change** (increment, bonus, late investment proof, regime switch): the projected annual tax changes, and the adjustment clause smooths the difference over the months left. A bonus in month 8, for instance, raises `annual_tax`; the shortfall is collected over months 9–12, so months 8–12 each carry a higher TDS (the common "January–March spike" documented by Runtime HRMS and 1Dollars).

---

## 4. The annual tax computation (steps 2–4 in detail)

The order of operations follows the **Form 16 / Form 24Q Part-B computation worksheet** published with CBDT Circular 03/2025:

1. **Gross Salary** — basic + DA + allowances (HRA, conveyance, special) + bonus + commission + arrears + perquisites (Section 17(1) + Section 17(2)).
2. **(Old regime only) Exemptions under Section 10** — HRA exemption (least of actual HRA / rent paid − 10% of salary / 40% or 50% of basic), LTA, transport allowance, children-education allowance, etc. _Not available under the new regime (Section 115BAC / Section 154 of the 2025 Act) except employer NPS contribution and certain retirement benefits._
3. **Section 16 deductions** (both regimes):
   - Standard deduction: **₹50,000 (old regime)** / **₹75,000 (new regime, FY 2026-27)** — applied _once_ on aggregate salary.
   - Entertainment allowance (old regime).
   - Tax on employment / professional tax (actual, capped at ₹2,500/yr constitutionally).
4. **Income chargeable under "Salaries"** = step 1 − steps 2 − 3.
5. **+ Other income** (Section 192(2B)) — e.g. interest income declared by the employee, house-property loss (capped at ₹2,00,000 for self-occupied).
6. **Gross Total Income** = step 4 + step 5.
7. **− Deductions under Chapter VI-A** (old regime only) — 80C (₹1.5L), 80CCD(1B) (₹50,000), 80CCD(2) employer NPS, 80D (health insurance), 80G, 80TTA/80TTB, 24(b) home-loan interest, 80U/80DD, etc.
8. **Total Taxable Income** = step 6 − step 7.
9. **Slab tax** on total taxable income — using the applicable regime's rates (see Section 5).
10. **Rebate under Section 87A** — old regime: up to ₹12,500 (income ≤ ₹5L); new regime: up to ₹60,000 (zero tax on taxable income ≤ ₹12L, i.e. gross ≤ ₹12.75L incl. ₹75,000 standard deduction, FY 2026-27).
11. **Surcharge** — applied on tax if total income exceeds the threshold (see Section 5). _Marginal relief_ caps the surcharge so that tax does not jump discontinuously at the threshold.
12. **Health & Education Cess** — **4%** on (tax + surcharge).
13. **Relief under Section 89** (arrears / salary restructuring) — subtracted.
14. **Net annual tax** = slab tax − rebate + surcharge + 4% cess − Sec 89 relief.
15. **TDS already deducted** (current employer YTD + previous-employer TDS reported via Form 12B/12BB) is subtracted, and the **balance is spread over the remaining payroll months** → the monthly TDS.

---

## 5. Regime choice (old vs. new) and the slab rates for FY 2026-27

### 5.1 Which regime is used for TDS?

- **Default:** the **new tax regime** (Section 115BAC / Section 154 of the 2025 Act) is the _payroll default_. CBDT Circular 4/2023 directs employers to seek each employee's intended regime; **absent any intimation, payroll deducts under the new-regime rates** (confirmed by Runtime HRMS, 1Dollars, and CORAA).
- **Opting for the old regime:** the employee must **inform the employer** (and, under the 2025 Act, submit the renumbered **Form 124**) of the choice and furnish the evidence for old-regime exemptions/deductions (Rule 26C / Form 12BB). The choice _binds payroll for the year_ but is **not final** — the employee makes the actual regime election in the return.
- **Per-month recalculation:** the regime is selected once per financial year (it is not re-chosen every month), but the _TDS figure_ is recomputed every month under the **chosen regime** because the salary/deductions inputs change. A mid-year regime switch is unusual but permitted; it triggers a fresh annualisation under the new bracket.

### 5.2 Tax slab rates

**New tax regime — FY 2026-27 (Income-tax Act, 2025, Section 154)**

| Slabs (₹)             | Rate |
| --------------------- | ---- |
| 0 – 4,00,000          | Nil  |
| 4,00,001 – 8,00,000   | 5%   |
| 8,00,001 – 12,00,000  | 10%  |
| 12,00,001 – 16,00,000 | 15%  |
| 16,00,001 – 20,00,000 | 20%  |
| 20,00,001 – 24,00,000 | 25%  |
| Above 24,00,000       | 30%  |

- Standard deduction: ₹75,000 (new).
- 87A rebate: up to ₹60,000, zeroes tax when _taxable_ income ≤ ₹12,00,000 (i.e. gross ≤ ₹12,75,000 incl. the ₹75,000 standard deduction). **Marginal relief** applies just above ₹12L.
- Surcharge (new regime, FY 2026-27): 10% (₹12–25L), 15% (₹25L–50L), 25% (₹50L–1cr), 37% (above ₹1cr) — with marginal relief at each threshold (1Dollars; Runtime).

**Old tax regime — FY 2026-27 (Income-tax Act, 2025, Section 163 — the "legacy" head)**

| Slabs (₹)            | Rate |
| -------------------- | ---- |
| 0 – 2,50,000         | Nil  |
| 2,50,001 – 5,00,000  | 5%   |
| 5,00,001 – 10,00,000 | 20%  |
| Above 10,00,000      | 30%  |

- Senior citizen (>60) and super-senior (>80) get a higher nil-rate limit (₹3L / ₹5L).
- Standard deduction: ₹50,000 (old).
- 87A rebate: up to ₹12,500 (taxable income ≤ ₹5,00,000).
- Surcharge (old regime, per CBDT Circular 03/2025): >₹50L–1cr 10%; >₹1cr–2cr 15%; >₹2cr–5cr 25%; >₹5cr 37% (and a special 15%/25% track where dividend / special-rate income is included).

> Rates are _data, not code_ — every calendar/FY the Finance Act and a fresh CBDT circular update them. The CRMLeaf payroll library stores them as dated, source-cited tables precisely because they change annually.

---

## 6. How exemptions / declarations feed the projection

Per **Section 192(2D)** and **Rule 26C / Form 12BB**, the employer is _statutorily required_ to obtain the employee's evidence/particulars of prescribed claims, and must use them for "estimating income … and computing tax deductible." The declaration therefore directly alters the projection each month:

- **Investment declarations (Chapter VI-A):** the employee declares intended 80C(1)/80CCD(1B)/80D/24B etc. claims in April. The employer projects the full year's tax using these declarations. **Proof** (investment statements, premium receipts, rent receipts, lender PAN) must be submitted (usually by a January deadline). **If proof is missing/rejected, the declared deduction is removed from the projection** — the resulting shortfall in annual tax is then collected over the _remaining_ (few) months, producing the well-known Jan–Mar TDS spike (documented by Runtime HRMS, 1Dollars, Finin2min).
- **HRA exemption:** the employee declares expected rent paid and the landlord's PAN. The exemption is the _least_ of (actual HRA received) / (rent paid − 10% of salary) / (40/50% of basic). Recomputed monthly as actual rent bills are submitted.
- **Standard deduction:** applied automatically once per year on aggregate salary (₹75,000 new / ₹50,000 old); _not_ re-claimable per month.
- **House-property loss:** declared under Section 192(2B); netting capped at ₹2,00,000 and taken into account for the deduction (but the proviso to 192(2B) prevents it from _reducing_ TDS below what it would be without the other-income inclusion).
- **Other income / other TDS:** the employee declares under Section 192(2B); the employer may _increase_ (but only via house-property loss / other-TDS credit) the effect on the salary deduction.

**Practical consequence:** because the declaration is folded into every monthly recompute, the projected annual tax can move even when salary is flat, and the monthly TDS adjusts to keep the year-end total on target.

---

## 7. Worked illustrative example (FY 2026-27, new regime, flat ₹1,20,000/mo)

Employee: gross ₹1,20,000/month, no bonus, new regime, no other income, no other declarations.

| Month (M) | Annual projection (₹) | Taxable income (₹) | Annual tax (incl. cess) (₹) | Cumulative TDS deducted (₹) | Months left | This month TDS (₹)                |
| --------- | --------------------- | ------------------ | --------------------------- | --------------------------- | ----------- | --------------------------------- |
| 1 (Apr)   | 14,40,000             | 13,65,000          | 88,140                      | 0                           | 12          | 88,140 ÷ 12 = **7,345**           |
| 2 (May)   | 14,40,000             | 13,65,000          | 88,140                      | 7,345                       | 11          | (88,140 − 7,345) ÷ 11 = **7,345** |
| …         | unchanged inputs →    | …                  | 88,140                      | grows linearly              | …           | stays **7,345**                   |
| 12 (Mar)  | 14,40,000             | 13,65,000          | 88,140                      | 7,345×11 = 80,795           | 1           | (88,140 − 80,795) ÷ 1 = **7,345** |

Annual tax worked out (new regime): basic ₹4,00,000@0 + ₹4,00,000@5% (₹20,000) + ₹4,00,000@10% (₹40,000) + ₹1,65,000@15% (₹24,750) = ₹84,750; 4% cess ₹3,390 → **₹88,140**. (Matches the Runtime HRMS Priya example.) Because inputs are flat, the cumulative method yields a constant ₹7,345 — but the _mechanism_ is the Section 192(3) spread, not a naive "annual tax / 12."

Now a bonus of ₹1,50,000 in month 8:

| Month | Trigger        | Annual tax (₹)                                                             | Cumulative TDS (₹) | Months left | This month TDS (₹)                   |
| ----- | -------------- | -------------------------------------------------------------------------- | ------------------ | ----------- | ------------------------------------ |
| 8     | bonus declared | 88,140 + tax on ₹1.5L extra (@15%) ≈ 88,140 + 22,500 + cess ≈ **1,12,590** | 7,345 × 7 ≈ 51,415 | 5           | (1,12,590 − 51,415) ÷ 5 ≈ **12,235** |

The extra ₹~4,890/month is collected over months 8–12 — exactly the "catch-up" behaviour Section 192(3) was written to allow.

---

## 8. Deposit / filing obligations (so the projected figure is real cash)

- TDS must be **deposited with the government by the 7th of the following month**; for **March, the deadline is 30 April** (Section 192 read with the TDS timelines).
- Late deposit → **simple interest at 1.5% per month (18% p.a.)** under Section 201(1A).
- Late _filing_ of the quarterly TDS statement (Form 24Q → Form 143) → **₹200/day** under Section 234E; TDS deducted but not deposited → **criminal offence, up to 7 years imprisonment** under Section 276B.
- Form 16/130 (the employer's TDS certificate) must be issued to employees by **15 June** (Section 192(2C)).
- These obligations are _independent_ of the calculation method but bound its accuracy: the monthly figure computed by the algorithm is what is actually paid to the government, so the algorithm is the live control point.

---

## 9. Sources (authoritative)

1. **Income-tax Act, 1961, Section 192** (full text incl. 192(1), 192(2), 192(2B), 192(2C), 192(2D), 192(3)) — https://indiacode.ecourtsindia.com/income-tax-act/section/192.md and https://www.incometaxindia.gov.in/w/section-192-64 (text of subsection (1)–(6)).
2. **Income-tax Act, 2025, Section 392** (renumbered successor, effective 1 Apr 2026) — https://www.incometaxindia.gov.in/w/section-392-6 (shows (4)(a), (5)(a)/(b)/(c) — the 2025 equivalent of 192(2B)/192(2C)/192(2D)/192(3)).
3. **CBDT Circular No. 3/2025**, dated 20 February 2025 — _Income-tax deduction from salaries during FY 2024-25 under Section 192_; F. No. 275/107/2024-IT(B). PDF: https://caalley.com/itax25/circular-no-03-2025.pdf (full text incl. Form 16/24Q Annexure worksheets and the slab tables). Each FY a fresh circular is issued (Circular No. 24/2022 is the preserved baseline).
4. **Income-tax Rules, 1962 — Rule 26C** and **Form 12BB** (employee claim-evidence procedure, Section 192(2D) implementation) — https://financefriend.in/income-tax/employee-submit-form-12bb-employer/ and https://incometaxmanagement.com/Pages/Tax-Ready-Reckoner/TDS/TDS-on-Salary-Section-192.html (Rule 26C table).
5. **Finance Act / First Schedule** — the annual slab rates for each regime (referenced by every circular).
6. **Employers' implementation references** confirming the cumulative "spread the balance over remaining months" practice:
   - CRMLeaf `tds-calculator` (https://github.com/CrmLeaf/tds-calculator) — "Works out the tax to deduct from this month's salary by annualising the pay, taxing it properly, **subtracting what has already been deducted, and spreading the balance over the months that remain.**"
   - FyPayrun / CORAA `salary-tds-calculator` (https://coraa.ai/university/salary-tds-192-calculator) — `annual_income = YTD + (monthly × months_left) + lump_sums`; `monthly_tds = (total − ytd_deducted) ÷ months_left`.
   - `tdsman.com` (https://blog.tdsman.com/2025/05/section-192-tds-on-salary/) — target-cumulative formula `[(Annual Tax / 12) × Month Serial] − Cumulative TDS till Date`.
   - Runtime HRMS "TDS Calculation in India" (https://runtimehrms.com/blog/tds-calculation-india) — the 6-step employer method, the Jan–Mar spike explanation, and the Form 16/24Q → 130/143 / 12BB → 124 renumbering.
   - 1Dollars "TDS Salary Calculator FY 2026-27" (https://www.1dollars.org/p/tds-salary-calculator.html) — Section 392(1) reference, regime-choice default, and the monthly-TDS worked example.
7. **godigit TDS-on-salary** (https://www.godigit.com/income-tax/tds/tds-calculation) — the _average-rate_ formula `Average Rate = Annual Tax / Estimated Annual Income`.

---

## 10. Summary of the answer to each research question

1. **Exact algorithm:** (i) annualize full-year income from YTD actuals + expected remaining pay; (ii) subtract exemptions/deductions per the employee's regime; (iii) apply slabs + 87A rebate + surcharge + 4% cess (± Sec 89); (iv) this month's TDS = (annual tax − cumulative TDS already deducted) ÷ months remaining. Steps (i)–(iii) give the projected annual liability; step (iv) is the **Section 192(3)/392(5)(c) cumulative adjustment** permitted by statute.
2. **First month vs. subsequent:** Month 1 has no YTD history and no prior TDS, so it is `annual_tax ÷ 12` (a flat baseline). From month 2 onward the employer re-annualizes from _actual_ YTD salary and uses the Section 192(3) spread, so a changed salary/declaration/bonus is absorbed over the _remaining_ months (fewer months → larger per-month catch-up, the Jan–Mar spike).
3. **Exemptions/declarations:** obtained via **Rule 26C / Form 12BB (→ Form 124)**; fed into the projection each month (80C/80D/24B/80G declarations, HRA/LTA exemption, house-property loss via Section 192(2B), previous-employer income/TDS via Section 192(2)). Missing/rejected proofs remove the deduction mid-year and push the shortfall onto the remaining few months.
4. **Regime choice / per-month recalculation:** new regime is the payroll default; old regime is used only when the employee informs the employer and submits Form 124. The regime is fixed for the year, but **TDS is recomputed every month** under the chosen regime; a bonus, increment, or accepted/rejected declaration each triggers a fresh Section-192(3) adjustment to the remaining months.
5. **Authoritative sources:** Section 192 (IT Act 1961) / Section 392 (IT Act 2025); Section 192(3) / 392(5)(c) [the adjustment clause]; Rule 26C + Form 12BB; **CBDT Circular No. 3/2025** (annual TDS-on-salaries circular); the Form 16/24Q computation worksheet annexed to that circular.
