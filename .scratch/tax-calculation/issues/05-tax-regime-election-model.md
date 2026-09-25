# Tax Regime Election and Exemption Declaration Data Model

Type: grilling
Status: closed
Decision: Option A — Extended employees with tax_regime column (default 'new', Section 115BAC), created employee_tax_declarations table per financial year covering 80C, 80D, 80CCD(1B), 80E, 80G, 80TTA, 24(b), and annual rent paid with verification workflow. monthly_tds preserved strictly as an HR manual override (ADR 0026).

## Question

How should tax regime election and exemption/deduction declarations be stored, and what are the change rules during a financial year?

- Regime election: Should this be a simple `tax_regime` column on `employees` (enum: 'old'|'new'), or a separate election table with effective dates and history?
- Can an employee switch regimes mid-FY? If so, what are the valid windows (e.g., once per FY, or at the start of any month before TDS is finalized)?
- Exemption/deduction declarations: Which sections to support initially (80C, 80D, HRA, LTA, standard deduction)? Should these be stored as a JSONB declarations object on the employee, or as a normalized `tax_declarations` table with per-section amounts and proof-document links?
- What is the approval/validation workflow for declarations? Does HR need to verify proof documents before a declaration is active for TDS projection?
- How does this interact with ADR 0001's `monthly_tds` flat field — should it be replaced entirely by computed TDS, kept as a manual override, or deprecated?
