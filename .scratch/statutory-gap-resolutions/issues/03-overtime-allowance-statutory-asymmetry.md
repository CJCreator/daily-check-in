# 03: Overtime Allowance Calculation & Statutory EPF/ESIC Asymmetry

**What to build:**
Approved overtime hours from verified work sessions are calculated and integrated directly into the monthly payroll calculation as an explicit `Overtime Allowance` earnings component. Under Indian statutory regulations, Overtime Allowance is calculated using the industrial hourly rate formula `(Base Salary / 208 hours) × Overtime Multiplier × Approved OT Hours`. In compliance with statutory definitions, Overtime Allowance is included in gross remuneration for Employee State Insurance (ESIC) withholdings, but is excluded from Basic Wages for Employee Provident Fund (EPF) deductions.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] `computePayslip` extracts approved overtime hours from period work sessions.
- [ ] Calculates Overtime Allowance using `(Base Salary / 208 hours) * ot_multiplier * ot_hours`.
- [ ] Adds Overtime Allowance to Gross Pay and itemizes it on the payslip breakdown and PDF.
- [ ] Enforces statutory withholding asymmetry: Overtime Allowance is included in ESI gross, but excluded from EPF Basic Wage.
- [ ] Monthly payroll register export itemizes Overtime Hours and Overtime Allowance.
- [ ] Unit tests verify overtime rate math, statutory EPF exemption, and ESIC inclusion.
