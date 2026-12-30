# 0026: Automated income tax (TDS) computation engine and regime support

Date: 2026-09-25

We replaced the flat manual monthly TDS field with a dynamic Section 192 income tax projection engine supporting the New and Old tax regimes and cumulative YTD tracking.

## Status

Accepted (supersedes ADR 0001 TDS section)

## Context

Under ADR 0001, TDS was a flat HR-maintained monthly figure (`employees.monthly_tds`). Production payroll requires:

1. Dynamic income tax calculation under Section 192 of the Indian Income Tax Act.
2. Dual regime support: Section 115BAC (New Tax Regime) as default, and the Old Tax Regime with Chapter VI-A deductions and exemptions (`80C`, `80D`, HRA under Section 10(13A), LTA).
3. Cumulative Year-to-Date (YTD) projection across remaining months of the financial year (April to March).
4. Data prepared for statutory Form 16 certificates.

## Decision

1. **Replace flat TDS with dynamic projection.**
   - Payroll run creation computes monthly TDS dynamically instead of relying on a flat manual value.
   - `employees.monthly_tds` remains as an optional HR override. When null or zero, the engine computes TDS dynamically.

2. **Default regime and statutory slabs (`src/lib/tax.ts` is pinned to FY 2025-26, AY 2026-27).**
   - **New Tax Regime (Section 115BAC, default):**
     - ₹0 to ₹4,00,000 at 0%
     - ₹4,00,001 to ₹8,00,000 at 5%
     - ₹8,00,001 to ₹12,00,000 at 10%
     - ₹12,00,001 to ₹16,00,000 at 15%
     - ₹16,00,001 to ₹20,00,000 at 20%
     - ₹20,00,001 to ₹24,00,000 at 25%
     - Above ₹24,00,000 at 30%
     - Standard deduction: ₹75,000.
     - Section 87A rebate: up to ₹60,000 (zero tax up to ₹12,00,000 taxable income).
     - Health and Education Cess: 4%.
   - **Old Tax Regime (opt-in):**
     - ₹0 to ₹2,50,000 at 0%; ₹2,50,001 to ₹5,00,000 at 5%; ₹5,00,001 to ₹10,00,000 at 20%; above ₹10,00,000 at 30%.
     - Standard deduction: ₹50,000.
     - Section 87A rebate: up to ₹12,500 for taxable income up to ₹5,00,000.
     - Supports Chapter VI-A deductions (`80C` up to ₹1,50,000, `80D`, `80CCD(1B)`) and Section 10 exemptions (HRA, LTA).

3. **Cumulative YTD TDS algorithm (Section 192).**
   - `Monthly TDS = (Projected Annual Tax Liability - Cumulative TDS Deducted YTD) / Remaining Months in FY`.
   - `payroll_ytd_accumulators` stores cumulative gross pay, exemptions, and TDS deducted across April to March payroll runs.

4. **Two-tier verification and previous employer income.**
   - `employee_tax_declarations` stores declared and HR-verified amounts alongside proof documents and `verification_status`. `company_profile.tax_verification_cutoff_date` sets the cutoff (migration `0112_two_tier_tax_verification.sql`).
   - `employee_previous_employer_income` records Form 12B prior gross pay and prior TDS for mid-year joiners (migration `0126_previous_employer_income.sql`).

## Consequences

### Positive

- Automates monthly TDS reconciliation across the financial year.
- Supplies Form 16 Part A and Part B inputs.
- Keeps an optional manual HR override for one-off adjustments.

### Trade-offs

- Draft payroll runs must read cumulative financial-year accumulators.
- Tax slabs in `src/lib/tax.ts` are pinned to FY 2025-26 and must be updated explicitly for future Finance Acts.

## Implementation status

- **Applied in:**
  - Migration `0050`: `employee_tax_declarations` and `payroll_ytd_accumulators`.
  - Migration `0054`: restricted access to tax tables to HR instead of managers.
  - Migration `0112_two_tier_tax_verification.sql`: added verified amount columns, `proof_documents`, `verification_status`, and `company_profile.tax_verification_cutoff_date`.
  - Migration `0126_previous_employer_income.sql`: added `employee_previous_employer_income` for Form 12B inputs.
- **Verified by:** `tests/unit/tax.test.ts` and `tests/unit/tax-engine-invariants.test.ts`.

## Addendum (2026-09-29): audit corrections

A property-based review of `src/lib/tax.ts` fixed two defects:

1. **Surcharge marginal relief.** Income just above ₹50 lakh, ₹1 crore, or ₹2 crore (₹5 crore in the old regime) previously paid more extra tax than the extra income earned. Total tax plus surcharge is now capped at the threshold amount plus income above the threshold.
2. **Employer NPS cap.** Section 80CCD(2) allows 14% of basic pay under the new regime and 10% under the old regime for private employers. The engine previously applied 14% to both.

Known simplifications that remain: senior-citizen and very-senior-citizen exemption limits in the old regime are not modeled; taxable income and tax are not rounded to the nearest ten rupees (Sections 288A and 288B); Section 80G donations use declared values subject to HR verification.

## Addendum (2026-12-30): a table for each tax year

`src/lib/tax.ts` keeps one table per tax year instead of a single set pinned to FY 2025-26. FY 2025-26 and tax year 2026-27 have the same rates, slabs, deductions and surcharge (only the HRA cities differ, below): the Finance Bill 2026 (First Schedule, Part III) keeps the old-regime slabs, surcharge and cess, and does not change the new-regime rates in section 202 of the Income-tax Act, 2025. A year with no table is worked out on the latest one, and the declaration screen and Form 16 say so. Add the next year's table from an official source.

## Addendum (2026-12-30): HRA cities follow the tax year

Rule 279 of the Income-tax Rules, 2026 adds Bengaluru, Hyderabad, Pune and Ahmedabad to Delhi, Mumbai, Kolkata and Chennai as cities with the 50% of basic HRA limit, from tax year 2026-27. The city list sits with each year's table in `src/lib/tax.ts`, and the declaration screen words the tick-box from it. The stored value stays a yes/no tick that only the employee sets; a 2026-27 declaration with rent and no tick shows a hint naming the four new cities.

## Addendum (2026-12-30): changed after HR's check

When an employee changes a claimed figure or choice after HR's check, HR's approved amounts stay in force for the whole form, and new or larger claims do not count, until HR checks again. The employee, the open declaration and HR's employee list say "changed after HR's check", and HR sees which claims are more than was approved.

No new column is needed: HR's check stamps `verified_at`, and only an employee's change clears it, so a checked declaration (verification status other than pending) with no stamp has changed. Saving without a change keeps the stamp. This also covers declarations saved before this rule. Changing figures back still shows the mark until HR checks again.

## Addendum (2026-12-30): HR's check counts straight away

Owner decision. Once HR has checked a declaration (verified, partly verified or rejected), monthly payroll, final settlement, Form 16 and the employee's estimate use the approved amounts at once. This replaces "declared until the cut-off" for checked declarations only. A declaration HR has never checked still counts as claimed until the proof cut-off, and as zero after it. The rule lives in `calculateProjectedMonthlyTds`. A draft payroll run calculated before a check must be recalculated before it can be finalized.
