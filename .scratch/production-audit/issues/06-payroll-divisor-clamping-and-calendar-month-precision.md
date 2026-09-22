# Harden payroll gross pay divisor and calendar month rounding

Type: task
Status: resolved
Blocked by:

## Context

In [`src/lib/payroll.ts`](file:///C:/Users/HP/OneDrive/Desktop/Projects/KIRO/checkindaily/daily-check-in/src/lib/payroll.ts#L233-L236), gross pay is computed as:

```typescript
const baseSalary = round2(input.baseSalary || 0);
const perDay = baseSalary / Math.max(1, rule.standard_days_per_period);
const gross = round2(perDay * payable);
```

Where `rule.standard_days_per_period` defaults to 30.

## Flaw & Impact

1. **31-Day Month Overpayment**: In months with 31 days (e.g. March, May, July, August, October, December), an employee with full attendance has `payable = 31`. With `standard_days_per_period = 30`, `gross = (baseSalary / 30) * 31`, which is greater than their contracted base salary (e.g. ₹31,000 for a ₹30,000 salary).
2. **28/29-Day February Underpayment**: In February (28 days), an employee with 100% attendance receives `gross = (baseSalary / 30) * 28 = ₹28,000`, suffering a ₹2,000 penalty despite zero unapproved absences!
3. **Mid-Month Advance Calculation Distortion**: In [`src/lib/payroll.functions.ts`](file:///C:/Users/HP/OneDrive/Desktop/Projects/KIRO/checkindaily/daily-check-in/src/lib/payroll.functions.ts#L345), `countUntil = effectiveEnd < today ? effectiveEnd : today` caps scoped days to today if payroll is run before the end of the month, resulting in incomplete gross pay calculations.

## Remediation Guidance

Support both common statutory payroll calculation conventions:

1. **Calendar Days Mode (Default / Recommended)**: When `standard_days_per_period` is set to calendar days (e.g. `scopedDays`), `perDay = baseSalary / scopedDays`. An employee with 0 LOP receives exactly `baseSalary`.
2. **Fixed 30-Day Divisor Mode with Clamping**: If an organization explicitly configures fixed 30-day divisor:
   - When `lossOfPay === 0`, `gross = baseSalary` (clamp to base salary so 31-day months do not inflate pay).
   - Deductions for LOP should dock `(baseSalary / 30) * lossOfPay`, flooring at 0.

## Answer

- **Hardened Gross Pay Calculation in [`src/lib/payroll.ts`](file:///C:/Users/HP/OneDrive/Desktop/Projects/KIRO/checkindaily/daily-check-in/src/lib/payroll.ts#L233-L245)**:
  - If `scopedDays < rule.standard_days_per_period` (mid-period join or exit), proration applies: `perDay * payable`.
  - If `scopedDays >= rule.standard_days_per_period` and `lossOfPay === 0`, gross pay is clamped strictly to `baseSalary`, preventing 31-day month salary inflation.
  - If `lossOfPay > 0`, gross pay is calculated as `Math.max(0, round2(baseSalary - perDay * lossOfPay))`.
- **Added Unit Test in [`tests/unit/payroll.test.ts`](file:///C:/Users/HP/OneDrive/Desktop/Projects/KIRO/checkindaily/daily-check-in/tests/unit/payroll.test.ts#L411-L435)**:
  - Validated 31-day month full attendance clamps to base salary (₹30,000 instead of ₹31,000).
  - Validated 1 day absence in 31-day month docks exactly 1 day (₹29,000).
