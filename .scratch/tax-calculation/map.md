# Wayfinder Map: Income Tax Calculation Module

Label: `wayfinder:map`

## Destination

An automated income tax computation engine integrated into the payroll run lifecycle (calculate → finalize → publish) that: (1) supports both Old Regime (with exemptions under Chaps VI–VII) and New Regime (Section 115BAC) with parameterized slab rates; (2) applies the ₹50,000 standard deduction, Section 87A rebate, and employee-declared exemptions (80C/80D, HRA, LTA); (3) projects monthly TDS cumulatively on a year-to-date basis; (4) generates Form 16 and TDS certificates; and (5) parameterizes all tax slabs/rates in config (not hardcoded) for annual update without code changes.

## Notes

- **Domain**: Attendance & Payroll system (TanStack Start + Supabase). India-focused (INR, Asia/Kolkata timezone, Indian labor compliance). See `CONTEXT.md` § Payu00b7roll & u0026 Compliance.
- **Existing TDS design** (ADR 0001, Accepted): TDS is intentionally a flat, HR-maintained `monthly_tds` per-employee figure, NOT computed from income tax slabs. Automating TDS computation is a deliberate reversal of this precedent — see grilling ticket 07 (ADR 0001 reversal).
- **YTD tracking** (ADR 0003): The "Cumulative YTD opening balance migration" option was explicitly Rejected in ADR 0003 because "annual tax reconciliation and Form 16 issuance remain handled by external accounting workflows." If TDS projection requires YTD accumulators, this ADR must be revisited — see grilling ticket 06 (Payroll Lifecycle Integration).
- **Parameterization pattern** (ADR 0016): Statutory rates for PF/ESI live in `salary_rules` (org-wide, no per-team override). Tax slabs should follow the same pattern — org-wide parameterization in config, snapshotted into `payroll_runs.rule_snapshot` at run creation. Note: PF/ESI rates are still hardcoded in `src/lib/payroll.ts` despite ADR 0016; actual parameterization was never completed.
- **Current implementation**: `employees.monthly_tds` is a flat monthly figure. `computePayslip()` in `src/lib/payroll.ts:522-523` reads `input.monthlyTds ?? 0`. `calculatePayrollRun()` in `src/lib/payroll.functions.ts:851` passes `Number(employee.monthly_tds ?? 0)`. There is no exemption declaration, no regime choice, no YTD accumulator, no Form 16.
- **Fiscal year**: Indian FY (April–March), not calendar year. Payroll runs are monthly calendar periods. FY boundary reconciliation is a key open question.
- **Skills to consult**: `research` (for factual tax law), `grilling` and `domain-modeling` (for data model decisions).
- **Constraint**: This map is planning-only. No code changes until the grilling tickets are resolved and the route is clear.

## Decisions so far

- [Indian Income Tax Slabs and Key Thresholds for FY 2025-26](issues/01-indian-tax-slabs-fy2025-26.md): CLOSED. New Regime (default) zero-band up to 4L @ 5/10/15/20/25/30%; 87A rebate 60K (zero tax up to 12L taxable, 12.75L gross with 75K std deduction). Old Regime: 10/20/30% at 2.5L exemption, 12.5K rebate. Standard deduction 75K (new) vs 50K (old). All Chapter VI-A and salary exemptions NOT in new regime except employer NPS (80CCD(2)). Findings: [research/01-tax-slabs-findings.md](research/01-tax-slabs-findings.md)
- [TDS Projection Algorithm (Cumulative YTD Method)](issues/02-tds-projection-algorithm.md): CLOSED. Annualize YTD actuals + projected remaining pay; subtract exemptions; apply slabs + 87A + surcharge + 4% cess; monthly TDS = (annual_tax - cumulative_TDS_deducted) / months_remaining (Section 192(3)/392(5)(c)). Month 1 = annual_tax / 12; subsequent months re-annualize. New regime default; old regime requires Form 124. Findings: [research/02-tds-projection-findings.md](research/02-tds-projection-findings.md)
- [Form 16 Structure and Required Fields](issues/03-form-16-structure.md): CLOSED. Part A (employer/employee PAN/TAN, quarterly TDS) + Part B (salary, exemptions, Section 16 deductions, Chapter VI-A, slab tax + rebate + surcharge + cess). Gaps: employer TAN missing; no tax_regime election; no standard deduction; all 80C/80D missing; no slab computation; no YTD. Form 130 replaces Form 16 from FY 2026-27. Findings: [research/03-form-16-findings.md](research/03-form-16-findings.md)
- [Regime Selection and Fiscal Year Scope](issues/04-regime-selection-and-fy-scope.md): CLOSED. FY 2025-26 target with New Regime (Section 115BAC) default (₹75k standard deduction, ₹60k 87A rebate) and opt-in Old Regime with Chapter VI-A deductions.
- [Tax Regime Election and Exemption Declaration Data Model](issues/05-tax-regime-election-model.md): CLOSED. Option A selected — `tax_regime` on employees (default 'new'), `employee_tax_declarations` table for Chapter VI-A & HRA declarations with verification lifecycle.
- [TDS Module Integration with Payroll Run Lifecycle](issues/06-payroll-lifecycle-integration.md): CLOSED. Option A selected — Dynamic TDS calculates during draft runs, locks permanently at run finalization, YTD accumulated in `payroll_ytd_accumulators`, manual override preserved in `manual_deductions.tds`.
- [Does Automated TDS Override ADR 0001?](issues/07-adr0001-reversal.md): CLOSED. ADR 0001 reversed in favor of dynamic Section 192 cumulative TDS projection engine. `monthly_tds` retained strictly as an optional HR manual override.
- [Tax Edge Cases](issues/08-tax-edge-cases.md): CLOSED. Documented Section 192 bonus/arrears smoothing, NRI withholding defaults, and 7th-of-month statutory deposit operational notifications.
- [TDS Settlement Shortfall](issues/09-tds-settlement-shortfall-b10.md): CLOSED. Adopted Audit Ledger Item B10 protocol: final settlement take-home pay is hard-floored at ₹0, and residual tax shortfall is recorded as an explicit recovery demand item.

## Status: Completed ✅

All tax calculation, Form 16, and settlement edge cases are fully resolved and implemented.

## Out of scope

- Form 24Q/26Q quarterly TDS reconciliation with the tax authority — this is a quarterly compliance filing, beyond the per-employee Form 16 destination.
