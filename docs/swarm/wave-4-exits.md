# Wave 4: Exits, Full & Final Settlement and rehire

Goal: exits are paid on time and correctly, people can come back, and every letter is true.

Setup: `bun install`

Whole-plan check: `bun run typecheck && bun run lint && bun run test:unit && bun run build`

Read `docs/swarm/README.md` first. This wave assumes waves 2 and 3 are merged. CONTEXT.md defines the terms used here: Final Dues Deadline, Encashable Leave Type, Death or Disability Exit, Relieving Letter, Resignation Withdrawal, Rehire, Notice Buyout and Secure Document Link.

## 1. Settlement finalisation is all-or-nothing, and the separation payslip is complete

- Deliver:
  - Finalising locks the settlement, writes the payslip, archives the employee and cancels leave in one database transaction, or does nothing at all. A failure can always be retried.
  - The Synthesized Separation Payslip includes leave encashment, gratuity and recoveries, and its net pay equals the settlement net.
- Files:
  - `src/lib/fnf.server.ts`
  - `drizzle/migrations/0127_fnf_finalize_atomic.sql`
  - `tests/unit/fnf-finalize-atomic.test.ts`
- Check: `bun test tests/unit/fnf-finalize-atomic.test.ts && bun test tests/unit/fnf.test.ts`
- Difficulty: hard

## 2. Settlement tax, encashment rules and the Final Dues Deadline

- Deliver:
  - Settlement TDS comes from the full tax engine, projecting the year including the settlement. A TDS shortfall is never dropped.
  - Only Encashable Leave Types are paid out, using a new flag on attendance codes.
  - The notice-pay divisor is its own setting, separate from the encashment divisor.
  - Attendance days still awaiting approval in the exit month are listed for HR before the settlement is drafted. They are no longer silently counted as loss of pay.
  - Each settlement shows its Final Dues Deadline (Exit Date plus 2 working days, skipping holidays and week-offs), is flagged when overdue, and alerts HR.
- Files:
  - `src/lib/fnf.server.ts`
  - `src/lib/fnf.ts`
  - `src/features/offboarding/`
  - `drizzle/migrations/0128_encashable_and_deadline.sql`
  - `tests/unit/fnf-tax-encash-deadline.test.ts`
- Check: `bun test tests/unit/fnf-tax-encash-deadline.test.ts && bun run typecheck`
- Needs: item 1 (same file)
- Difficulty: hard

## 3. Gratuity rules

- Deliver:
  - Death and disability exit reasons pay gratuity regardless of tenure, to a recorded nominee or legal heir.
  - Keep today's rounding: a final part-year of 6 months or more counts as a full year. This is the owner's choice as company policy, more generous than the Act. Add a test that pins it.
  - Notice and gratuity waivers require a reason, which is stored.
- Files:
  - `src/lib/fnf.ts`
  - `src/lib/fnf.functions.ts`
  - `src/features/offboarding/SettlementDialog.tsx`
  - `drizzle/migrations/0129_exit_reason_nominee.sql`
  - `tests/unit/gratuity-rules.test.ts`
- Check: `bun test tests/unit/gratuity-rules.test.ts && bun run typecheck`
- Needs: item 2 (shared `fnf.ts`)
- Difficulty: hard

## 4. Neutral Relieving Letter

- Deliver:
  - The letter states only the joining and relieving dates.
  - The "no outstanding liabilities" line appears only when the recovery demand is zero and no clearance was waived.
- Files:
  - `src/lib/relieving-letter.ts`
  - `src/lib/fnf.functions.ts`
  - `tests/unit/relieving-letter.test.ts`
- Check: `bun test tests/unit/relieving-letter.test.ts`
- Needs: item 3 (same file)
- Difficulty: routine
- Note: move the letter text out of `fnf.functions.ts` (about line 1048) into `relieving-letter.ts`.

## 5. Resignation Withdrawal, Rehire and resend invite

- Deliver:
  - A pending exit can be withdrawn before finalisation, which returns the employee to active.
  - A former employee can be rehired on their original record: history is kept, sign-in is unbanned, and a new service start date is recorded. The unique email index no longer blocks this.
  - Employees on "Pending first login" rows get a "Resend invite" button. Add it only if one doesn't already exist.
- Files:
  - `src/lib/onboarding.server.ts`
  - `src/lib/offboarding.server.ts`
  - `src/lib/rehire.functions.ts`
  - `src/features/employees/EmployeesTable.tsx`
  - `drizzle/migrations/0130_withdraw_rehire.sql`
  - `tests/unit/withdraw-rehire.test.ts`
- Check: `bun test tests/unit/withdraw-rehire.test.ts && bun run typecheck`
- Difficulty: hard

## 6. Notice Buyout, Secure Document Link and loose ends

- Deliver:
  - The notice-shortfall recovery is labelled Notice Buyout and needs an approval line.
  - HR can issue a one-time Secure Document Link, which expires and is single-use, so a former employee can download their own payslips, Form 16 and letters after the alumni window.
  - Asset clearances re-sync when assets are assigned during the notice period.
  - The unused settlement status `approved` is removed or wired up.
- Files:
  - `src/lib/secure-document-link.server.ts`
  - `src/routes/api/public/document-link.ts`
  - `src/lib/offboarding.server.ts`
  - `drizzle/migrations/0131_secure_document_link.sql`
  - `tests/unit/secure-document-link.test.ts`
- Check: `bun test tests/unit/secure-document-link.test.ts && bun run typecheck`
- Needs: item 5 (shared `offboarding.server.ts`)
- Difficulty: hard (public link to private files)
