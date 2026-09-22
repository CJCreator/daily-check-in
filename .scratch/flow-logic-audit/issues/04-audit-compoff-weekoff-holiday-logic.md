# Audit comp-off, week-off crediting and holiday logic

Type: research
Status: resolved
Blocked by: none

## Question

Does special-day crediting behave correctly? Trace: Comp-Off Credit accrual (working on Company Holiday or Week Off) → consumption and balance tracking; Implicit Week-Off Credit during payroll (unmarked scheduled week-off counts payable); Week-Off Pattern resolution (org default vs team override, alternate Saturdays, 5/6-day weeks); Company vs Optional Holiday handling (quota, approval, payroll treatment). Look for: double crediting (comp-off + implicit week-off on the same date), comp-off earned but unconsumable, pattern resolution disagreeing between attendance UI and payroll engine, holidays evaluated in the wrong timezone.

## Answer

### F1 — HIGH: Comp-Off Credit accrual does not exist

The glossary defines Comp-Off Credit as earned by "recording an approved working attendance entry on a scheduled Company Holiday or Week Off", and `comp_off_days` has a payslip column plus a `show_comp_off` company setting — but no accrual flow exists anywhere: no server function or cron converts a `P`/`WFH` entry on a week-off/holiday date into a comp-off balance, and no balance store for it exists (`comp_off_days` is only a computed payslip figure, `payroll.functions.ts:425`). `mark.tsx` marks a working code on a Sunday; payroll then counts that day as a normal present day (no extra credit, no compensating day off). The documented entitlement is vaporware — employees who worked holidays never receive anything to consume.

### F2 — MEDIUM: CL allowance in payroll ignores the ledger entirely

`computePayslip` uses `availableLeaveBalance` only "if available" (`payroll.ts` casualExcess), falling back to the flat monthly `cl_monthly_allowance` — and the only caller (`calculatePayrollRun`, `payroll.functions.ts`) **never passes it**. So excess-CL LOP is computed against the monthly allowance, not the employee's accrued balance (which the ledger was built for, and which ticket 01 shows is never decremented anyway). Two employees with the same marks but different accrued balances get identical results; "casual leave exceeding available balance" (the documented LOP trigger) never actually consults a balance.

### F3 — LOW: Optional Holiday handling is display-only

`company_holidays.is_optional` exists and the engine filters `is_optional: false` for auto-credit (`payroll.functions.ts`), but an employee cannot _claim_ an optional holiday: no request flow ties the glossary's "subject to quota and approval" to any code — marking it would just be a manual code with no quota enforcement. Documented quota/approval semantics are unimplemented. (Arguably a missing feature rather than broken logic — flag for ticket 09 to rule in/out.)

### Verified sound

- **No double crediting**: auto-credit is strictly ordered — holiday only `if !markedDates.has(d)`, week-off only `if !marked && !holiday` — so a marked day, a holiday, and a scheduled week-off can never all be credited for the same date; comp-off (had it existed) is a manual code and would suppress week-off crediting for that date by the same `markedDates` check.
- **Implicit Week-Off Credit** matches the glossary exactly: unmarked scheduled week-off → `WO` → payable, no false LOP, no DB rows written.
- **Week-Off Pattern resolution**: single source `isWeekOff()` used by the engine; patterns (5-day, 6-day, alternate-Saturday via ordinal-week math, custom days) evaluated on UTC-pinned dates — no timezone drift for date-only strings; team override resolves via `ruleFor(snapshot, team_id)` from the run snapshot, so UI and engine agree as long as both read the same rules (they do).
- **Mandatory holiday auto-credit** respects join/exit scoping (`hDate >= start && hDate <= countUntil`) — no crediting outside employment.
