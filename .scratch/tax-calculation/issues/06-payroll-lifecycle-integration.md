# TDS Module Integration with Payroll Run Lifecycle

Type: grilling
Status: closed
Decision: Option A — Section 192 TDS calculation integrates into computePayslip during calculation and draft recalculation, locking permanently at run finalization. Prior YTD earnings are accumulated from finalized payslips and tracked in payroll_ytd_accumulators table. HR manual overrides in manualDeductions.tds take precedence whenever specified.

## Question

How should the tax computation engine integrate with the existing payroll run lifecycle (draft → calculate → finalize → publish)?

- **Calculate phase**: The tax engine needs YTD cumulative income (from prior finalized runs in the FY) to project monthly TDS. But ADR 0003 explicitly rejected "Cumulative YTD opening balance migration." Should this be revisited, and if so, where are YTD accumulators stored — on the employee record, on the payslip, or as a separate accumulator table?
- **Finalize phase**: Currently, finalize is gated by `input_hash` (F22 fingerprint) which includes `monthly_tds` as a scalar. When TDS becomes computed (not static), what inputs does the fingerprint need to cover — tax regime election, exemption declarations, prior YTD state? Should a change to regime/declarations invalidate a draft run?
- **Lock boundary**: The user's requirements say "TDS is locked at finalize." How does this interact with the existing F34 recalculation model that preserves HR overrides via `manual_deductions`? Should computed TDS be recalculable until finalize (like PF/ESI) or locked at calculate like the current flat `monthly_tds`?
- **Snapshot**: Should tax slab rates and regime/declaration rules be snapshotted into `payroll_runs.rule_snapshot` at run creation, consistent with how PF/ESI/PT and attendance-code treatments are snapshotted today?
