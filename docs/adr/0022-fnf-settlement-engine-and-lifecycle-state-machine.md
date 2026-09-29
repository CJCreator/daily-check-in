# 0022. Full & Final (F&F) Settlement Engine and Lifecycle State Machine

Date: 2026-09-16

## Status

Accepted

## Context

Employees exiting an organization require mid-period salary settlement, leave encashment, statutory gratuity, and notice period reconciliation. In many Indian jurisdictions, Payment of Wages acts mandate disbursing final dues within 2 to 7 working days following the employee's Last Working Day (LWD).

Prior to this decision, exiting employees had an `exit_date` field on the `employees` table, but mid-period salary calculations were forced into the standard monthly company-wide `payroll_runs` batch. This caused severe operational compromises:

1. Delaying an employee's settlement until the regular month-end payroll run violates statutory disbursement windows.
2. Running the entire organization's monthly payroll early to settle a single departing employee disrupts ongoing attendance recording and monthly reporting.
3. Departing employees remained active in the system on day LWD+1 without clear lifecycle gates, allowing continued check-ins or unapproved leave requests.

## Decision

1. **Dedicated Isolated F&F Settlement Entity**:
   Introduce a dedicated settlement workflow and table (`fnf_settlements`) separate from monthly `payroll_runs`. An F&F settlement can be initiated, calculated, approved, and finalized immediately upon an employee's LWD without altering or blocking the org-wide monthly payroll batch.

2. **5-Stage Offboarding Lifecycle State Machine**:
   Every departing employee transitions through an authoritative 5-stage state machine tracked via `employees.offboarding_status`:
   - `active`: Standard employment. Full attendance marking, leave application, and team access.
   - `notice_period`: Resignation submitted and LWD assigned. Daily check-in and leave applications remain active; exit countdown visible.
   - `clearance_pending`: LWD reached. Daily attendance check-in access is permanently frozen. Departmental asset and dues clearance is initiated.
   - `settlement_drafted`: Departmental clearances reviewed. Prorated salary, leave encashment, notice period shortfall, and gratuity are calculated into a draft settlement sheet for HR review.
   - `settled_and_archived`: Settlement finalized, net pay disbursed (or recovery demand issued), exit documents generated, and account archived into a restricted read-only Alumni Vault.

3. **Pending Leaves & Attendance Reconciliation**:
   - Any pending leave requests for dates $\le \text{LWD}$ must be approved or rejected before finalizing the settlement draft.
   - Any pending leave requests for dates $> \text{LWD}$ are automatically cancelled with status `withdrawn_due_to_exit`.
   - Unmarked calendar days between period start and LWD are treated as Loss of Pay (absent) unless covered by approved leave, company holiday, or scheduled week-off.

## Consequences

### Positive

- Strict statutory compliance with separation disbursement timelines without forcing artificial company-wide payroll cycles.
- Clear administrative boundaries preventing departing staff from continuing attendance marking past LWD.
- Deterministic reconciliation of pending leaves eliminating distorted encashment payouts.

### Negative / Trade-offs

- Requires dedicated settlement UI and isolated database tables alongside standard monthly payroll runs.

## Implementation status (2026-09-29)

- **Applied in:** migration 0019 (`fnf_settlements`, `fnf_clearances`), 0042 (lifecycle and work-session lockout). From-scratch replay of migrations 0000 to 0059 succeeds (`tests/integration/apply-migrations.test.ts`). Whether it is applied in production is confirmed only by `scripts/verify-production.sql`.
- **Verified by:** `tests/unit/fnf*.test.ts`; the `notice_period` to `clearance_pending` step is now automatic (`src/lib/offboarding.server.ts`, `tests/unit/offboarding-advance.test.ts`, migration 0057); re-initiating never moves someone back out of `settlement_drafted`.
- **Caveat:** Finalising is refused while any clearance is pending (`src/lib/fnf.functions.ts`); drafting is allowed so the numbers can be seen, by design.
