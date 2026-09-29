# 0026. Automated Income Tax (TDS) Computation Engine and Regime Support

Date: 2026-09-25

## Status

Accepted (Supersedes ADR 0001 § TDS)

## Context

Under ADR 0001, Tax Deducted at Source (TDS) was consciously designed as a flat, HR-maintained monthly figure (`monthly_tds`) on the `employees` record. While this reduced complexity during initial development, real payroll operations require:

1. Dynamic, statutory income tax computation under Section 192 of the Indian Income Tax Act.
2. Dual regime support: Section 115BAC (New Tax Regime) as default, and the Old Tax Regime with Chapter VI-A deductions and allowances (80C, 80D, HRA under Section 10(13A), LTA).
3. Cumulative Year-to-Date (YTD) projection algorithms that distribute tax liability across remaining months of the fiscal year (April to March).
4. Automation of statutory Form 16 / TDS certificate data generation.

## Decision

1. **Reversal of ADR 0001 Flat TDS Precedent**:
   - The primary tax calculation mechanism will no longer be a manual flat monthly figure. Instead, an automated TDS projection engine will compute monthly TDS dynamically during payroll run creation.
   - The legacy `employees.monthly_tds` column is retained strictly as an optional HR manual override path (analogous to `manual_deductions` for PF/ESI/PT). When null or zero, the system computes TDS dynamically; when populated by HR, it overrides the projection.

2. **Default Regime & Statutory Parameters (FY 2025-26 / AY 2026-27)**:
   - **New Tax Regime (Section 115BAC)** is the organization-wide default:
     - ₹0 – ₹4,00,000 @ Nil
     - ₹4,00,001 – ₹8,00,000 @ 5%
     - ₹8,00,001 – ₹12,00,000 @ 10%
     - ₹12,00,001 – ₹16,00,000 @ 15%
     - ₹16,00,001 – ₹20,00,000 @ 20%
     - ₹20,00,001 – ₹24,00,000 @ 25%
     - Above ₹24,00,000 @ 30%
     - Standard Deduction: ₹75,000.
     - Section 87A Rebate: up to ₹60,000 (yielding zero tax up to ₹12,00,000 taxable income, or ₹12,75,000 gross with standard deduction).
     - Cess: 4% Health & Education Cess across all tiers.
   - **Old Tax Regime (Opt-In)**:
     - Slabs: 0–2.5L @ Nil; 2.5L–5L @ 5%; 5L–10L @ 20%; Above 10L @ 30%.
     - Standard Deduction: ₹50,000.
     - Section 87A Rebate: up to ₹12,500 for taxable income <= ₹5,00,000.
     - Supports Chapter VI-A deductions (80C up to ₹1.5L, 80D, 80CCD(1B)) and Section 10 exemptions (HRA, LTA).

3. **Cumulative YTD TDS Algorithm (Section 192)**:
   - Monthly TDS is calculated as:
     $$\text{Monthly TDS} = \frac{\text{Projected Annual Tax Liability} - \text{Cumulative TDS Deducted YTD}}{\text{Remaining Months in FY}}$$
   - Financial year accumulators (`employee_tax_accumulators`) track cumulative gross pay, exemptions, and TDS deducted across April–March calendar payroll runs.

## Consequences

### Positive

- Fully automated, legally compliant Indian payroll processing with zero manual spreadsheet reconciliation.
- Prepares verified statutory datasets for Form 16 Part A and Part B generation.
- Retains HR manual override agility for special one-off tax adjustments.

### Negative / Trade-offs

- Requires maintaining cumulative fiscal year accumulators across 12 monthly payroll runs.
- Increases computational complexity during draft payroll run generation.

## Implementation status (2026-09-29)

- **Applied in:** migration 0050 (`employee_tax_declarations`, `payroll_ytd_accumulators`). From-scratch replay of migrations 0000 to 0059 succeeds (`tests/integration/apply-migrations.test.ts`). Whether it is applied in production is confirmed only by `scripts/verify-production.sql`.
- **Verified by:** `tests/unit/tax.test.ts` and `tests/unit/tax-engine-invariants.test.ts` (surcharge relief, monotonicity, 87A boundary, monthly TDS sums to the annual liability). Access to the tax tables was corrected by 0054 (N6).
- **Caveat:** Not modelled: senior-citizen exemption limits, the Section 288A and 288B rounding to ten rupees, and eligibility caps on Section 80G. See the addendum below.

## Addendum (2026-09-29): corrections found by audit

A property-based review of `src/lib/tax.ts` found and fixed two departures from the rules it implements:

1. **Surcharge marginal relief.** The function's own comment promised it; it was not implemented, so a taxable
   income just over ₹50 lakh, ₹1 crore or ₹2 crore (₹5 crore in the old regime) paid more extra tax than the extra
   rupees earned. Total tax plus surcharge is now capped at the tax and surcharge payable at the threshold plus
   the income above it.
2. **Employer NPS cap.** Section 80CCD(2) allows 14% of basic under the new regime but 10% under the old regime
   for a private employer. The engine used 14% for both.

Known simplifications that remain, and are not defects to be found again: senior-citizen and very-senior-citizen
exemption limits in the old regime are not modelled; tax and taxable income are not rounded to the nearest ten
rupees (Sections 288A and 288B); donation deductions (80G) are taken as declared, with HR verifying eligibility.
`tests/unit/tax-engine-invariants.test.ts` pins the corrected behaviour.
