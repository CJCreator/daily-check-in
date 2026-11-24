# 04: Split-Period Weighted Proration for Mid-Month Salary Revisions

**What to build:**
When an employee's compensation is updated mid-month in `employee_salary_history`, the monthly payroll calculation engine evaluates attendance, daily wage rates, and Loss of Pay across distinct sub-periods. Unpaid absences (Loss of Pay) are docked at the exact daily rate active on the calendar date the absence occurred (e.g. pre-hike rate vs post-hike rate). The final monthly payslip clearly itemizes the blended earnings components and statutory deductions.

**Blocked by:** None (can start immediately)

**Status:** ready-for-review

- [x] `calculatePayrollRunCore` queries `employee_salary_history` to identify active salary revision effective dates within the payroll period.
- [x] If a mid-period revision exists, the calculation splits the period into sub-periods with corresponding base salary rates.
- [x] Loss of Pay (LOP) days dock wages at the specific daily rate active on the calendar date of the absence.
- [x] Statutory deductions (PF, ESI, PT, TDS) evaluate on the aggregate monthly gross and basic wages.
- [x] Payslip breakdown displays sub-period rates and total prorated earnings cleanly.
- [x] Unit tests verify single-hike months, multi-hike months, and exact date-anchored LOP deductions.
