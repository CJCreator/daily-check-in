# TDS Projection Algorithm (Cumulative YTD Method)

Type: research
Status: resolved
Blocked by: none

## Question

How is Tax Deducted at Source (TDS) on salary computed and projected on a monthly basis under the Indian Income Tax Act, specifically the cumulative year-to-date (YTD) method? The employer is required to compute TDS based on the progressive tax slabs applied to the employee's projected annual income, deducting monthly the tax accrued on the cumulative salary received so far minus any tax already deducted. What is the exact formula and algorithm for this projection, including how it handles regime choice (old vs. new), exemptions/declarations (Section 10, Chapter VI-A), and the monthly recalculation as YTD income accumulates?

## Answer

**Legal basis**: Section 192(3) / Section 392(5)(c) (Income-tax Act 2025) authorises the cumulative YTD adjustment — employers may raise or lower each month's deduction to cancel out prior under/over-deductions.

**Algorithm (cumulative YTD method)**:

1. **Annualize**: `annual_income = YTD_salary_actual + (monthly_gross × months_remaining) + lump_sums`
2. **Deduct**: subtract standard deduction, HRA/LTA exemptions, Chapter VI-A declarations, house-property loss
3. **Slab tax**: apply the chosen regime's progressive rates to `taxable_income`
4. **Layer**: apply §87A rebate (+marginal relief) → surcharge → 4% cess → §89 relief
5. **Spread**: `monthly_tds = (annual_tax − cumulative_tds_deducted) ÷ months_remaining`

**First month (M=1)**: no YTD history → `monthly_tds = annual_tax ÷ 12` (flat baseline from projected annual liability).

**Subsequent months (M≥2)**: re-annualize from actual YTD salary → recompute annual tax → spread the difference over remaining months. A salary/declaration change (e.g., bonus in month 8) raises the annual tax and the shortfall is collected over fewer remaining months — the Jan–Mar TDS spike. Flat inputs yield a constant monthly TDS.

**Regime choice**: New Regime (§115BAC) is the default; old regime only when the employee informs the employer (Form 124). Regime is fixed for the FY, but TDS is recomputed every month under the chosen regime. Employer NPS contribution (§80CCD(2)) is the primary deduction available in the new regime; all Chapter VI-A deductions are old-regime-only.

**Declarations**: obtained via Rule 26C / Form 12BB (→ Form 124). Missing/rejected proofs mid-year remove deductions from the projection, pushing the shortfall onto the remaining months.

**Deposit obligation**: TDS must be deposited by the 7th of the next month (30 April for March); late deposit incurs 1.5% monthly interest; late filing of Form 24Q incurs ₹200/day.

**Full findings**: [research/02-tds-projection-findings.md](research/02-tds-projection-findings.md)
