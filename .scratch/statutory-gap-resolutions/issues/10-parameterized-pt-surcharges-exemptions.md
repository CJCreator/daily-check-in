# 10: State-Specific Professional Tax (PT) Surcharges & Demographic Exemptions

**What to build:**
The `PtSlab` configuration in `salary_rules` is extended to support optional month-specific overrides (such as the Maharashtra February ₹300 surcharge to meet the ₹2,500 annual statutory ceiling) and demographic exemptions (such as the Maharashtra exemption for female employees earning gross wages below ₹25,000/month). `computePayslip` evaluates the run's calendar month and the employee's gender attributes against the active slabs.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] Extend `PtSlab` type in `salary_rules` with optional `month_override` (e.g. `{ month: 2, amount: 300 }`) and `gender_exemption` (e.g. `{ gender: 'female', max_gross: 25000 }`).
- [ ] Salary Rules UI in Policies hub allows configuring month-specific surcharges and gender thresholds on PT slabs.
- [ ] `computePayslip` matches gross wages, run period month, and employee gender against parameterized slabs.
- [ ] Payslip breakdown and statutory PT export reflect the adjusted deduction.
- [ ] Unit tests verify standard slabs, February surcharge, and female wage exemption.
