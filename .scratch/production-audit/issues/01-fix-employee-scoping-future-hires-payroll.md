# Fix employee scoping for future hires in payroll runs

Type: task
Status: resolved
Blocked by:

## Context

In [`src/lib/blockers.server.ts`](file:///C:/Users/HP/OneDrive/Desktop/Projects/KIRO/checkindaily/daily-check-in/src/lib/blockers.server.ts#L25-L45), the `scopeEmployees` function defines who is scoped into a payroll run:

```typescript
export async function scopeEmployees(
  db: Db,
  teamId: string | null,
  periodStart?: string,
): Promise<ScopedEmployee[]> {
  let q = db
    .from("employees")
    .select("...");

  if (periodStart) {
    q = q.or(`active.eq.true,exit_date.gte.${periodStart}`);
  } else {
    q = q.eq("active", true);
  }

  if (teamId) q = q.eq("team_id", teamId);
  const { data } = await q.order("name");
  return (data ?? []) as ScopedEmployee[];
}
```

## Flaw & Impact

1. **Future Hire Leakage**: If an employee joins on September 15th (`join_date = '2026-09-15'`) and is marked `active: true` upon onboarding, any payroll run executed for August (`2026-08-01` to `2026-08-31`) will scope them in because `active.eq.true` evaluates to true!
2. **False Blockers**: When `runBlockers` evaluates the run in [`src/lib/blockers.server.ts`](file:///C:/Users/HP/OneDrive/Desktop/Projects/KIRO/checkindaily/daily-check-in/src/lib/blockers.server.ts#L107-L120), if that future employee does not yet have a `base_salary` configured, it logs a blocker: `Missing base salary`. This halts payroll calculation for the entire company for the previous month.
3. **Ghost 0-Day Payslips**: If the salary blocker is overridden, [`calculatePayrollRun`](file:///C:/Users/HP/OneDrive/Desktop/Projects/KIRO/checkindaily/daily-check-in/src/lib/payroll.functions.ts#L340-L347) calculates `scopedDays = 0` and generates a ₹0 payslip row in `payslips` for an employee who wasn't even at the company during the period.

## Remediation Guidance

Pass both `periodStart` and `periodEnd` to `scopeEmployees(db, teamId, periodStart, periodEnd)`. Update the query filter to strictly enforce:
```typescript
q = q.lte("join_date", periodEnd);
if (periodStart) {
  q = q.or(`exit_date.is.null,exit_date.gte.${periodStart}`);
}
```
Add unit tests verifying that employees with `join_date > period_end` are excluded from scoping and blockers.

## Answer

- **Fixed `scopeEmployees` in [`src/lib/blockers.server.ts`](file:///C:/Users/HP/OneDrive/Desktop/Projects/KIRO/checkindaily/daily-check-in/src/lib/blockers.server.ts#L25-L45)**:
  - Added `periodEnd?: string` parameter to `scopeEmployees`.
  - Added `if (periodEnd) q = q.lte("join_date", periodEnd)` to ensure employees joining after the payroll period ends are excluded from the scope.
- **Updated `runBlockers` & `calculatePayrollRun`**:
  - `runBlockers` passes `run.period_end` to `scopeEmployees`.
  - [`src/lib/payroll.functions.ts`](file:///C:/Users/HP/OneDrive/Desktop/Projects/KIRO/checkindaily/daily-check-in/src/lib/payroll.functions.ts#L81-L84,L228) forwards `run.period_end` into `scopeEmployees`.
- **Verified via Integration Test**:
  - Added future hire assertion in [`tests/integration/server-functions.test.ts`](file:///C:/Users/HP/OneDrive/Desktop/Projects/KIRO/checkindaily/daily-check-in/tests/integration/server-functions.test.ts#L189-L208).
  - Confirmed that employees with future `join_date` are omitted from scoped payroll calculations and do not generate false blockers.

