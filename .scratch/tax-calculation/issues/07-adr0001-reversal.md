# Does Automated TDS Override ADR 0001?

Type: grilling
Status: closed
Decision: ADR 0001 reversed in favor of dynamic Section 192 cumulative TDS projection engine. Existing `monthly_tds` is retained strictly as an optional HR manual override path (analogous to manual PF/ESI overrides), defaulting to computed TDS when null or unset.

## Question

ADR 0001 (Accepted) explicitly states: "TDS is not dynamically calculated from income tax slabs, but is maintained by HR as a flat monthly deduction (`monthly_tds`) on the employee record." This is a conscious Phase 1 design decision with stated rationale.

The user's request asks for automated TDS computation with regime support, exemptions, and YTD projection — directly reversing this precedent.

- Is this an explicit reversal of ADR 0001, requiring an ADR amendment?
- Should `monthly_tds` be deprecated entirely, replaced by a computed `deduction_tds` on payslips (driven by the new engine)?
- Or should it be kept as a manual override path (like `manual_deductions` for PF/ESI/PT), where HR can override the computed TDS while the system auto-projects in the default case?
- What is the migration strategy: how does the system transition existing employees who currently have `monthly_tds` set to the new computed model?
