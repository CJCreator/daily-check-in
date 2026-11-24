# Statutory Payroll, Timekeeping, and Separation Gap Resolutions

To eliminate discrepancies between operational user interfaces, labor law mandates, and the calculation engines, we established cohesive policies for incomplete punches, overtime allowances, mid-period compensation revisions, separation payslips, cross-midnight shifts, composite half-days, and tax verification.

## Context & Problem

Several core subsystems had divergent business logic:

1. Auto-closed work sessions were warned in the UI as causing Loss of Pay, but were credited as full paid Present days by the payroll engine.
2. Overtime and night-shift premium parameters existed in salary rules, but were disconnected from `computePayslip`.
3. Mid-month salary revisions were recorded in history but could only be evaluated at a single static monthly rate.
4. Final separation settlements (F&F) risked double payment in active draft monthly payroll runs and omitted exit-month wages from monthly EPF/ESIC statutory return exports.
5. Cross-midnight shifts and multi-day leaves around weekends lacked deterministic attribution rules (majority hours and sandwich policies).
6. A single-entry-per-day database constraint blocked employees from recording a half-day working punch alongside a half-day approved leave.
7. Tax declarations lacked an auditable transition from provisional investment declarations to HR-verified proofs.

## Decisions

1. **Incomplete Punch Lifecycle & Half-Day Deduction**:
   - An unclosed work session auto-terminated by the nightly sweep immediately downgrades its `attendance_entries` record to status code `INC` (Incomplete Punch).
   - If not regularized by the payroll run finalization date, an `INC` entry is docked as a **0.5-day Loss of Pay** (recognizing the morning punch-in while penalizing the unverified departure). Regularization remains unlocked until the payroll batch is finalized.

2. **Overtime Allowance Calculation & Statutory Asymmetry**:
   - Overtime wages are computed as `(Base Salary / 208 hours) × Overtime Multiplier × Approved Overtime Hours` and added as an explicit `Overtime Allowance` to Gross Pay.
   - In accordance with statutory law, Overtime Allowance is subject to Employee State Insurance (ESIC) withholdings, but is statutorily excluded from Basic Wages for Employee Provident Fund (EPF) deductions.

3. **Split-Period Weighted Proration**:
   - Mid-month compensation revisions evaluate attendance and daily rates across distinct sub-periods. Unpaid absences (Loss of Pay) are docked at the exact daily rate active on the calendar date the absence occurred.

4. **F&F Synthesized Separation Payslips & Independent Disbursement**:
   - Finalizing a Full & Final Settlement synthesizes an immutable `payslips` record, which auto-purges any duplicate draft payslip from active monthly payroll runs while ensuring exit-month wages are captured in monthly statutory returns (EPF ECR, ESIC).
   - Net settlement funds are disbursed off-cycle via an independent voucher, excluded from the regular month-end bank transfer export.

5. **Slot-Based Half-Day Attendance**:
   - The attendance model incorporates an explicit slot attribute (`full_day`, `first_half`, `second_half`), permitting a morning working punch and an afternoon approved leave to coexist deterministically on the same calendar date.

6. **Majority Hours Shift Rule & Configurable Sandwich Policy**:
   - A cross-midnight work session belongs to whichever calendar date contains the majority (>50%) of worked hours for the purpose of week-off, holiday, and comp-off credit determination.
   - Intervening week-offs and holidays during multi-day leaves are governed by a configurable `sandwich_rule_enabled` policy flag on `leave_rules`.

7. **Rolling Comp-Off Token Validity**:
   - Earned Comp-Off credits maintain an individual 90-day validity window from the date worked. They do not carry forward across calendar year-end rollovers and are ineligible for cash encashment in separation settlements.

8. **Two-Tier Tax Declaration Lifecycle**:
   - Income tax deductions transition from provisional employee self-declarations (`declared_amount`, April–December) to HR-audited documentary proofs (`verified_amount`, January–March). Unverified claims automatically drop to zero at the verification cutoff, reconciling annual TDS before financial year-end.
