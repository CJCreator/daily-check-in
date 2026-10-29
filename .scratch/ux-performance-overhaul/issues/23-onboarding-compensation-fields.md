# 23 — Onboarding compensation fields

**What to build:** Optional HR-only compensation capture during onboarding so new employees are payroll-ready
without a separate salary update.

**Blocked by:** 05 — Navigation shell and hubs.

**Status:** resolved

**Slice:** Payroll + HR

- [x] HR can set monthly base salary, salary effective date, and tax regime during onboarding.
- [x] Employees and managers cannot read or write these fields through onboarding.
- [x] Basic percentage, PF, ESI, and PT continue to derive from salary rules.
- [x] Validation covers amount, effective date, and tax regime.
- [x] A new employee with compensation provided does not trigger the missing-salary blocker.
- [x] Bulk onboarding remains compatible; compensation changes are audited.
- [x] Tests cover permissions, validation, readiness, and bulk compatibility.

## Resolution
1. In `src/lib/onboarding.functions.ts` & `src/lib/onboarding.server.ts`:
   - Added validation for optional `baseSalary`, `salaryEffectiveDate`, and `taxRegime`.
   - Enforced HR-only scope via `sanitizeCompensationForScope` so non-HR callers cannot supply compensation fields.
   - Initialized `base_salary`, `join_date` from effective date, `tax_regime`, and `tax_regime_declared_at` on employee record creation.
   - Recorded `set_employee_compensation` audit log upon creation with compensation.
2. In `src/routes/_authenticated/onboard.tsx`:
   - Added conditional HR-only form section for Monthly Base Salary (₹), Salary Effective Date, and Tax Regime (New/Old), hidden from managers.
3. In `src/components/EmployeeProfileDialog.tsx`:
   - Added HR-only Compensation & Tax inspection section showing base salary, effective date, and tax regime, hidden from non-HR viewers.
4. Verified in unit tests: `tests/unit/onboarding-compensation.test.ts`.
