# Wave 3: Income tax, filings and salary revisions

Goal: the tax actually deducted matches what employees are told, and the filings are honest.

Setup: `bun install`

Whole-plan check: `bun run typecheck && bun run lint && bun run test:unit && bun run build`

Read `docs/swarm/README.md` first. This wave assumes wave 2 is merged, because the One-Time Earnings lines must already exist.

## 1. Statutory Working Papers

- Deliver:
  - Rename the 24Q, Form 16, ECR, ESIC and PT exports as working papers in the UI and in the file names.
  - Refuse to export while any included employee is missing a UAN or an ESI IP number, and list who is missing it. Never write placeholder zeros.
  - ECR leaves out non-PF members, uses the configured `pf_wage_ceiling`, and writes whole-number NCP days.
  - ESIC employer share is counted only for people who actually had ESI deducted.
  - 24Q drops the hard-coded standard deduction and treats PF as Chapter VI-A only under the old regime.
  - Off-cycle F&F payslips are included alongside the regular slip.
- Files:
  - `src/lib/payroll-reports.functions.ts`
  - `src/features/payroll/hooks/usePayrollExports.ts`
  - `tests/unit/statutory-working-papers.test.ts`
- Check: `bun test tests/unit/statutory-working-papers.test.ts && bun run typecheck`
- Difficulty: hard

## 2. Form 16 matches the TDS actually deducted

- Deliver: Form 16 uses the same verified-amount rule after the cutoff as the TDS engine, so "balance tax" is correct in both directions.
- Files:
  - `src/lib/form16.server.ts`
  - `src/lib/form16.ts`
  - `tests/unit/form16-consistency.test.ts`
- Check: `bun test tests/unit/form16-consistency.test.ts`
- Difficulty: hard

## 3. Tax Regime Lock and proof-upload checks

- Deliver:
  - Regime choice and declarations can be edited until the annual proof cutoff (15 Feb), then they're refused.
  - Proof uploads accept only the current or next financial year and only stored-document references, never outside URLs.
- Files:
  - `src/lib/tax.functions.ts`
  - `src/features/tax/`
  - `tests/unit/tax-regime-lock.test.ts`
- Check: `bun test tests/unit/tax-regime-lock.test.ts && bun run typecheck`
- Difficulty: routine

## 4. Previous Employer Income (Form 12B)

- Deliver:
  - HR records a mid-year joiner's previous gross and TDS for the financial year.
  - The year-to-date tax projection includes it.
- Files:
  - `src/lib/tax-payroll.server.ts`
  - `src/lib/previous-employer.functions.ts`
  - `src/features/tax/components/PreviousEmployerCard.tsx`
  - `drizzle/migrations/0126_previous_employer_income.sql`
  - `tests/unit/previous-employer-income.test.ts`
- Check: `bun test tests/unit/previous-employer-income.test.ts && bun run typecheck`
- Needs: item 3 (shared `src/features/tax/`)
- Difficulty: routine

## 5. Salary Revision with effective date and reason

- Deliver:
  - The salary dialog asks for an effective date and a reason, and shows past revisions using the existing `recordSalaryRevision`, `getEmployeeSalaryHistory` and `getSalaryAsOf`.
  - A revision dated into an already-paid month creates an arrears One-Time Earning in the next draft run.
- Files:
  - `src/features/employees/useEmployeeMutations.ts`
  - `src/features/employees/SalaryRevisionDialog.tsx`
  - `src/lib/employee.functions.ts`
  - `tests/unit/salary-revision.test.ts`
- Check: `bun test tests/unit/salary-revision.test.ts && bun run typecheck`
- Difficulty: hard
