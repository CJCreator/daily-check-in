# Audit payroll run lifecycle and blockers

Type: research
Status: resolved
Blocked by: none

## Question

Does the Payroll Run lifecycle behave correctly? Trace: create draft → rule snapshot (`payroll_runs.rule_snapshot`) → blocker detection (`blockers.server.ts`: missing salary, pending leave) → Unmarked Loss of Pay conversion → calculate wages → finalize → 2-step publish with immutability lock → payslip generation → Payroll Adjustment in a later run. Look for: attendance/leave mutating between calculate and finalize without invalidation, snapshot drifting from live config before calculation, payslips readable before publish, adjustments double-counting, runs creatable for periods already covered by a published run.

## Answer

### F1 — MEDIUM: Finalize does not verify the payslips are fresh

`finalizePayrollRun` only checks that payslips exist (`payroll.functions.ts` — "Calculate the run before finalizing it"); there is no `calculated_at` on the run and no comparison against recent attendance/leave mutations. Attendance entries remain legally editable until the run is finalized (migration 0013 locks only `finalized`/`published`), so HR can: calculate on the 25th → a manager fixes a missing day on the 28th → finalize → publish, and employees are paid on stale numbers with no warning. The draft UI encourages recalculation but nothing enforces or even flags staleness at the finalize gate.

### F2 — LOW/MEDIUM: Overlapping runs can double-pay an employee

`createPayrollRun` dedupes only on `(period_start, team_id)` — nothing prevents an org-wide run (`team_id = null`) **and** a team run covering the same month, both scoping the same employees (`scopeEmployees(null)` includes everyone). The employee gets two payslips for the same period across two runs, and both runs' lockouts then block attendance edits. No overlap check, no warning in the run UI.

### Verified sound

- **Snapshot integrity**: `createPayrollRun` snapshots all statutory + calendar parameters (PF/ESI/week-off gap already fixed by production-audit); calculation reads only the snapshot via `ruleFor` — no drift from live config between create and calculate.
- **Unmarked LOP**: engine derives LOP from `scopedDays - markedDays` with join/exit/today scoping — correct, including the full-period clamps fixed by production-audit ticket 06.
- **Blocker flow**: pending-leave and missing-salary blockers (minus explicit overrides) hard-block `calculatePayrollRun`, matching the "{n} item(s) require attention" language.
- **Draft recalculation**: `delete` + re-`insert` of payslips preserves manual deduction overrides carried from the previous draft pass.
- **Publish gate**: requires `finalized`, 2-step modal with type-`PUBLISH` confirmation, conditional `.eq("status","finalized")` update, PDFs uploaded before the status flip, audit log, per-employee notifications.
- **Payslip privacy**: `payslipDownloadUrl` requires owner + `published` run (HR exempt); draft/finalized payslips are not downloadable by employees — nothing leaks pre-publish.
- **Immutability**: no mutation path on finalized/published payslips (`setPayslipDeduction` refuses `status !== "draft"`); attendance edit lockout enforced at DB level (0013) and in both override server functions.
- **Payroll Adjustment**: by design happens as fresh entries in a _later_ run (there is no retro-edit path on published runs) — coherent with the glossary; no double-count mechanism found.
