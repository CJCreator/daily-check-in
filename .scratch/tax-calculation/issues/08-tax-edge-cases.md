# Issue 08: Tax Calculation Edge Cases (Bonus Smoothing, NRI Rules & Deposit Deadlines)

> **Label:** `wayfinder:task`  
> **Parent:** Income Tax Calculation Module - Wayfinder Map  
> **Status:** Closed ✅  
> **Decision:** Documented standard Section 192 smoothing for arrears/bonuses, NRI withholding defaults, and 7th-of-month statutory deposit operational notifications.

---

## 1. Problem Statement & Scope

As tax calculations evolve from basic monthly projections to enterprise operational edge cases, three distinct scenarios require documented policies:
1. **Bonus and Arrears Remuneration Spikes:** One-off performance bonuses or retrospective salary arrears can abruptly push an employee into higher tax brackets (e.g. 15% to 30%).
2. **Non-Resident Indian (NRI) Taxation:** Employees working abroad or on cross-border expatriate assignments.
3. **Statutory Deposit Deadlines:** Mandatory remittance of deducted TDS to the Central Government under Section 200 of the Income Tax Act.

---

## 2. Policy & Engine Specifications

### 2.1 Section 192 Bonus and Arrears Smoothing
- **Statutory Principle:** Under Section 192(3), employers are permitted to adjust for excess or deficient tax deductions by smoothing tax liability over the remaining months of the financial year.
- **Engine Rule:**
  - When an irregular earning item (bonus, performance incentive, retrospective arrears) is paid in month $m$, it is added to the actual YTD gross pay.
  - The annual tax liability is recalculated for the entire fiscal year.
  - The incremental tax is not deducted in a single lump sum; rather, the remaining tax is divided evenly across the remaining months $(12 - m + 1)$, preventing catastrophic take-home reduction.

### 2.2 Non-Resident Indian (NRI) Tax Rules
- **Standard Baseline:** System assumes Indian tax residency by default.
- **NRI Handling:**
  - If an employee is classified as non-resident for tax purposes:
    - Surcharge and cess apply identically.
    - Slabs follow Section 115BAC New Regime unless specifically opted out.
    - Foreign tax credits (Section 90/91 DTAA) are excluded from the automated monthly payroll engine and handled during annual IT return filing by the individual.

### 2.3 7th-of-Month Statutory Deposit Alerts
- **Legal Mandate:** Under Rule 30 of Income Tax Rules, TDS deducted during a calendar month must be deposited to the credit of the Central Government (via Challan ITNS 281) on or before the **7th of the succeeding month** (except for March, where the deadline is April 30th).
- **System Notification:**
  - Operational banner in HR Payroll Cockpit activates from the 1st through the 7th of each month.
  - System logs an informational reminder: "TDS deducted for [Month] must be remitted via Challan 281 by 7th [Next Month] to prevent Section 201(1A) 1.5%/month interest penalty."
