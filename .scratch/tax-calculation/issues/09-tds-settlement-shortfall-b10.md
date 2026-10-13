# Issue 09: Full & Final Settlement TDS Shortfall (Audit Ledger Item B10)

> **Label:** `wayfinder:task`  
> **Parent:** Income Tax Calculation Module - Wayfinder Map  
> **Status:** Closed ✅  
> **Decision:** Adopted Audit Ledger Item B10 protocol: when projected TDS exceeds net final settlement wages, the excess shortfall is capped at zero take-home pay and recorded as an explicit "TDS Shortfall Recovery Demand" item with an employee invoice.

---

## 1. Problem Statement (Audit Ledger Item B10)

In Full and Final Settlement (FnF) scenarios, an employee exiting mid-year may have received significant irregular payments (bonuses, vested stock payouts, or arrears) earlier in the year when monthly TDS deductions were smoothed over an assumed 12-month tenure.

Upon premature exit (e.g. Month 4):
- The annual taxable income remains high.
- The entire residual annual tax liability becomes immediately due upon departure.
- If the remaining tax exceeds the employee's final month earnings and encashment balance:
  $$\text{Final Gross Pay} - \text{Cumulative Residual TDS} < 0$$
- A naive calculation produces a **negative Net Pay** figure, which cannot be processed via standard bank payout batches or salary slip generation.

---

## 2. Adopted Architecture & Settlement Protocol

### 2.1 Flooring & Split Liability
1. **Net Take-Home Floor:**
   $$\text{Final Settlement Net Pay} = \max(0, \text{Gross Settlement} - \text{Total Deductions})$$
   The payslip take-home pay is hard-floored at ₹0.00.
2. **Recorded Shortfall Recovery Item:**
   - Any residual tax that could not be deducted from final wages is computed:
     $$\text{TDS Shortfall} = \text{Required Final TDS} - \text{Actual Deducted TDS}$$
   - The shortfall is logged in `fnf_settlement_items` (or `payroll_manual_deductions`) as an explicit demand item:
     - Item: `TDS_SHORTFALL_RECOVERY_DEMAND`
     - Status: `pending_recovery_from_employee`
     - Description: "Statutory Section 192 TDS liability exceeding final salary settlement."

### 2.2 Clearance & Form 16 / 24Q Reporting
- **Option A (Employee Remittance):** Exiting employee pays the shortfall directly to the company before final relieving letter release. The company deposits the amount under Challan 281 and issues Form 16 reflecting full tax credit.
- **Option B (Unrecovered Shortfall):** If uncollected, the company reports only the actual tax deducted in Form 24Q and Part A of Form 16. The employee is provided a formal notice advising them to remit the balance as Self-Assessment Tax under Section 140A when filing their annual ITR.
