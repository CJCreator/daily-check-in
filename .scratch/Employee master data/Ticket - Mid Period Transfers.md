# Mid-Period Transfers

> **Label:** `wayfinder:grilling`  
> **Parent:** Employee Master Data Spec - Wayfinder Map  
> **Status:** Closed ✅  
> **Decision:** Unified payslip with proportional cost-center allocation: single monthly payslip issued to prevent dual statutory deduction capping issues; gross salary split proportionally across cost centers based on calendar days worked pre/post transfer date. Attendance approval chains transfer to the new manager immediately on effective date without altering prior finalized attendance entries.

---

## Question

Define rules for employee transfers between departments/cost-centers mid-pay-period:

**Scenarios:**

- Transfer effective date falls within a payroll period (e.g., 15th of month, period is 1st-30th)
- Transfer between departments with different cost centers
- Transfer between teams with different Team Leads/Managers
- Transfer with concurrent salary change

**Decisions:**

- **Proration**: Split payable days by department based on effective date
  - Option A: Pro-rate salary by days in each department
  - Option B: Full period salary charged to new department (simpler, but distorts cost center reporting)
  - Option C: Configurable per org — prorate vs. full-period assignment
- **Reporting**: Payroll register shows department-wise breakdown; cost center reports reflect proration
- **Attendance**: Existing attendance entries before transfer stay with old department; new entries with new department
- **Approval chain**: Transfer may change approval routing mid-period — how to handle in-flight leave requests?
- **Effective date vs. processing date**: Transfer recorded on 15th but processed on 20th — which date governs?
- **Reversal**: Can a transfer be cancelled/backdated? Audit implications.
