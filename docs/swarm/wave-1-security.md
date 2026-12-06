# Wave 1: Security and data guards

Goal: close the remaining holes where the wrong person can change money or identity data.

Setup: `bun install`

Whole-plan check: `bun run typecheck && bun run lint && bun run test:unit && bun run build`

Read `docs/swarm/README.md` first; its rules apply to every item.

## 1. Bank detail change needs salary permission and a second approver

- Deliver:
  - `saveEmployee` requires `salary.edit` to change PAN, bank fields or monthly TDS. With `people.edit` alone, those fields can't be changed and the existing values stay.
  - A Bank Detail Change is stored as pending and applies only after a second authorised person, never the requester, approves it.
  - Approve and reject buttons on the employee screen, with every step written to the audit log.
- Files:
  - `src/lib/employee.functions.ts`
  - `src/lib/bank-detail-change.server.ts`
  - `src/features/employees/`
  - `drizzle/migrations/0120_bank_detail_change.sql`
  - `tests/unit/bank-detail-change.test.ts`
- Check:
  - `bun test tests/unit/bank-detail-change.test.ts && bun run typecheck`
  - The tests cover: a profile editor can't change the bank account; the requester can't approve their own change; the change applies only after approval.
- Difficulty: hard (payroll-redirect fraud)

## 2. Employee save guards

- Deliver:
  - PAN is checked against `^[A-Z]{5}[0-9]{4}[A-Z]$`, using the regex in `src/lib/tax-declarations.ts`. IFSC is checked against `^[A-Z]{4}0[A-Z0-9]{6}$`. The account number must be 9 to 18 digits.
  - Each failure shows as an inline field error in `EmployeeEditDialog`, not as a raw database error.
  - Saving a form whose statutory fields never loaded doesn't wipe the stored PAN or bank details. Only fields actually sent are written.
  - Archived and alumni employees can't be edited.
- Files:
  - `src/lib/employee.functions.ts`
  - `src/features/employees/EmployeeEditDialog.tsx`
  - `tests/unit/employee-save-guards.test.ts`
- Check: `bun test tests/unit/employee-save-guards.test.ts && bun run typecheck`
- Needs: item 1 (same file)
- Difficulty: routine

## 3. HR can't verify their own tax declaration

- Deliver: `verifyTaxDeclaration` refuses when the declaration belongs to the caller.
- Files:
  - `src/lib/tax.functions.ts`
  - `tests/unit/tax-self-verify.test.ts`
- Check: `bun test tests/unit/tax-self-verify.test.ts`
- Difficulty: routine

## 4. Bank-transfer file checks payroll permission

- Deliver:
  - The server function behind the bank sheet requires payroll permission.
  - It builds rows from the stored payroll run, not from data the browser sends.
- Files:
  - `src/lib/exportPayrollXlsx.functions.ts`
  - `tests/unit/bank-file-permission.test.ts`
- Check: `bun test tests/unit/bank-file-permission.test.ts`
- Difficulty: routine

## 5. Set-password screen matches the real password rule

- Deliver:
  - The checklist shows the special-character rule.
  - A failed `mark_first_login` is reported to the user and written to the audit log, not only to the browser console.
- Files:
  - `src/routes/set-password.tsx`
  - `tests/unit/set-password-rules.test.ts`
- Check:
  - `bun test tests/unit/set-password-rules.test.ts`
  - The test asserts that every rule in `validatePasswordComplexity` (`src/lib/security.ts`) appears in the checklist.
- Difficulty: lookup

## 6. Database tests run on every change

This item comes first because about 18 migrations follow it, and unit tests can't exercise SQL functions.

- Deliver:
  - CI starts a throwaway Postgres service, applies all migrations, and runs `bun run test:integration`.
  - Integration tests fail instead of silently skipping when `CI=true` and no test database URL is set.
  - The `test` script in `package.json` and CI run the same suites.
- Files:
  - `.github/workflows/ci.yml`
  - `tests/integration/`
  - `package.json`
- Check: `.github/workflows/ci.yml` has a job with a `postgres` service that runs `bun run test:integration`, and every `skipIf(!testDbUrl)` in `tests/integration` is also guarded by `!process.env.CI` (derived)
- Difficulty: routine
