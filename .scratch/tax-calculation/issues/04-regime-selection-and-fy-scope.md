# Regime Selection and Fiscal Year Scope for TDS Module

Type: grilling
Status: closed
Decision: Target FY 2025-26 (AY 2026-27). New Tax Regime (Section 115BAC) is the organization default with ₹75,000 standard deduction and ₹60,000 Section 87A rebate. Employees have an opt-in declaration window for the Old Tax Regime with Chapter VI-A deductions and ₹50,000 standard deduction. TDS projection tracks cumulative YTD payroll runs within the April–March FY window.

## Question

Which tax regimes and fiscal year should the automated TDS/Income Tax module target, and what is the scope of the fiscal year boundary handling?

- Should the module support both Old Regime (with exemptions) and New Regime (Section 115BAC) for FY 2025-26?
- Which Assessment Year(s) should be the first target?
- The Indian FY runs April–March, but `payroll_runs` are monthly calendar periods. How should the FY boundary be handled — does the module need to track YTD accumulators across 12 monthly runs (April–March), and how does the existing hard cutover (no pre-cutover data, per ADR 0003) interact with this?
- Should non-salaried income be considered for TDS projection, or only earnings from this payroll system?
