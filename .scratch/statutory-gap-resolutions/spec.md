# Specification: Statutory Payroll, Timekeeping, and Separation Gap Resolutions

## Purpose & Scope
This specification implements the resolutions established in ADR 0031 to align operational UX, database models, statutory Indian labor compliance (Code on Wages, Factories Act, EPF, ESIC, State PT, Income Tax Act Sec 192), and calculation engines across CheckInDaily.

## Key Subsystems & Deliverables
1. **Incomplete Punch Lifecycle**: Auto-closed shifts downgrade to `INC`; unregularized punches dock a 0.5-day Loss of Pay deduction at payroll finalization while allowing regularization until finalization.
2. **Slot-Based Attendance**: Replaces single-day constraint with `(date, slot)` supporting `full_day`, `first_half`, and `second_half` for composite punch/leave days.
3. **Overtime Allowance**: Adds hourly overtime wages `(Base Salary / 208 hours * OT Multiplier * Approved OT Hours)` to Gross Pay, with ESIC withholding and EPF exemption.
4. **Split-Period Proration**: Evaluates mid-period salary revisions with exact-date Loss of Pay attribution.
5. **F&F Synthesized Separation Payslips**: Finalizing separation generates an immutable payslip record, purges exiting employee from active monthly draft runs, and issues an independent off-cycle disbursement voucher.
6. **Majority Hours Shift Rule**: Cross-midnight shifts attribute to the date containing >50% of worked hours for weekend/holiday comp-off derivation.
7. **Leave Shortfall Splitting**: Approvers can convert overdrawn leaves to Loss of Pay, splitting requests into approved paid leave and approved `LWP`.
8. **Configurable Sandwich Rule**: Per-code/team toggle to include intervening week-offs and holidays during multi-day leaves.
9. **Rolling Comp-Off Token Validity**: 90-day validity window per earned token, expiring automatically, excluded from year-end rollover carry-forward and F&F encashment.
10. **State-Specific Professional Tax**: Parameterized `PtSlab` supporting month surcharges (e.g. Feb ₹300) and demographic exemptions (female wage thresholds).
11. **Two-Tier Tax Declaration Lifecycle**: Transition from provisional self-declarations (`declared_amount`) to HR-audited documentary proofs (`verified_amount`) with automated Q4 shortfall recovery.
