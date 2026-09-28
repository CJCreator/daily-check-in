# Form 16 Structure and Required Fields for TDS Compliance

Type: research
Status: resolved
Blocked by: none

## Question

What is the structure and required fields of Form 16 (TDS Certificate for Salaried Employees) under the Indian Income Tax Act, including its two parts (Part A: Summary of TDS and Part B: Details of Salary) and Annexure-2A/2B (details of tax deducted by previous employers)? What specific data points does an employer need to populate, and how do those map to the data available in this payroll system (gross pay, basic wage, exemptions, TDS deducted, PAN, etc.)?

## Answer

**Form 16** is the annual TDS certificate (§203 IT Act), issued by 15 June, in two parts:

- **Part A** (TRACES-generated): employer/employee IDs (PAN, **TAN**, employee code), employment period, FY/AY, quarterly TDS deposited summary with BSR/challan details.
- **Part B (Annexure)**: full salary and tax computation — gross salary (§17(1)/(2)/(3)), §10 exemptions (HRA, LTA, gratuity), §16 deductions (standard deduction, professional tax), Chapter VI-A deductions (80C, 80D, 80E, 80G, 80TTA, 80CCD), and the final tax computation (tax, §87A rebate, surcharge, 4% cess).

**Critical system gaps for Form 16 generation**:

| Gap                                   | Severity | Detail                                                                                               |
| ------------------------------------- | -------- | ---------------------------------------------------------------------------------------------------- |
| Employer **TAN** missing              | Blocker  | No `tan` field in `company_profile`. Part A impossible without it.                                   |
| Tax regime election missing           | Blocker  | No `tax_regime` field on `employees`. Part B B0 cannot be populated.                                 |
| Standard deduction not applied        | High     | ₹75,000 (new) / ₹50,000 (old) — not in `computePayslip()`.                                           |
| All Chapter VI-A deductions missing   | High     | No 80C/80D/80E/80G/80TTA/80CCD — requires employee declarations.                                     |
| Income tax slab computation missing   | High     | Part B items 13–17 (tax, rebate, surcharge, cess) require a parameterized tax engine.                |
| No YTD accumulation                   | High     | Form 16 is annual; monthly payslips must aggregate across FY (April–March).                          |
| HRA exemption formula missing         | Medium   | `hra` is computed but exemption formula not implemented (no rent receipt / landlord PAN collection). |
| Perquisite tracking missing           | Medium   | No Section 17(2) tracking. Form 12BA required when salary > ₹1.5L.                                   |
| External data (BSR, CIN, 24Q receipt) | Low      | Comes from TRACES/Form 24Q filing, not the payroll engine.                                           |

**Transition note**: Form 16 is being replaced by **Form 130** (3 parts) under the IT Act 2025, effective FY 2026-27. Implementation should target Form 16 now but plan for Form 130.

**Full findings**: [research/03-form-16-findings.md](research/03-form-16-findings.md)
