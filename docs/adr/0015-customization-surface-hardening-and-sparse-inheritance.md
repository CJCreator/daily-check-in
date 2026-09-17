# 0015: Customization Surface Hardening and Sparse Rule Inheritance

To enable HR and Administrators to safely self-serve organizational settings without developer intervention, eliminate workflow crashes on new codes, and prevent configuration drift across teams, we decided to transition team rule overrides to sparse nullable inheritance, bind attendance codes to explicit payroll treatment classifications, auto-scaffold approval chains for new approval-requiring codes, and protect holiday calendar integrity against payroll runs.

## Status

Accepted

## Context

The initial settings surface provided basic CRUD interfaces for attendance codes, approval chains, salary rules, and company holidays, but suffered from several architectural gaps:

1. Team salary rule overrides cloned the entire organization parameter set into concrete row values at insert time. When the organization standard later changed, team overrides remained silently frozen at old values. Additionally, four parameters (`basic_percentage`, `pt_amount`, `pt_threshold_gross`, `max_cl_carry_forward`) existed in the database and engine but were omitted from the user interface.
2. Attendance codes could be created with `requires_approval = true` without an associated chain, causing subsequent leave submissions to fail with unroutable errors. Furthermore, custom codes had no wage classification, causing them to be ignored or miscalculated in payroll.
3. Approval chain modifications wiped and re-inserted stages with new IDs while leave requests tracked current progress via a raw integer `stage_order`, risking invalid states for in-flight requests.
4. Company holidays were dynamically injected into payroll calculations, allowing deletions of historical holidays to silently alter draft or recalculated payroll runs without visual indicators on daily attendance views.

## Considered Options

1. **Status Quo (Full Row Cloning, Code Hardcoding, Unconstrained Chain Edits)**: Keep full-row cloning on team rules, hardcode payroll code classifications in TypeScript, and allow unconstrained chain and holiday modifications. Rejected because it creates subtle configuration drift, breaks leave workflows, and requires developer code deploys for standard operational policies.
2. **Strict Lockout on All In-Use Configurations**: Completely block any edit to salary rules, chains, codes, or holidays once any employee, request, or attendance entry is linked. Rejected because operational rules legitimately evolve over time and require graceful administrative adaptation.
3. **Sparse Inheritance, Explicit Code Treatments, and Workflow Safeguards**:
   - Transition `salary_rules` team overrides to nullable columns where `NULL` indicates dynamic inheritance from the active organization-level default. Expose all 7 parameters (`standard_days_per_period`, `cl_monthly_allowance`, `late_arrivals_per_lop`, `basic_percentage`, `pt_amount`, `pt_threshold_gross`, `max_cl_carry_forward`) in the administrative UI.
   - Introduce an explicit `payroll_treatment` classification (`paid_working`, `paid_non_working`, `unpaid_loss_of_pay`, `leave_deduction`) on `attendance_codes` so any custom code created by HR computes correctly in payroll.
   - Automatically scaffold an organization-default 1-stage approval chain whenever a code is marked `requires_approval`, and prevent stage deletion if pending requests currently sit at that stage order.
   - Protect company holidays from deletion or date shifting if they fall within the date range of existing payroll runs, and surface company holidays on daily attendance grids.

## Consequences

- Team salary overrides only store the specific fields that deviate from the organization default; all other fields dynamically reflect organization rule updates.
- HR can customize all statutory thresholds, percentages, and carry-forward caps directly through `/salary-rules`.
- Creating new attendance codes is fully self-serve and self-describing for the payroll engine.
- Approval workflow integrity is preserved for in-flight leave requests.
- Company holidays are protected against retrospective deletion that would invalidate payroll batches.
