# 01: Incomplete Punch Lifecycle & 0.5-Day Loss of Pay Deduction

**What to build:**
When an employee's work session is automatically terminated by the nightly sweep without a manual check-out, the system automatically downgrades their attendance entry to status code `INC` (Incomplete Punch). On the Home cockpit, the employee is alerted with an action to submit an attendance regularization request. If the employee does not regularize the punch before the payroll run is finalized, the calculation engine docks a 0.5-day Loss of Pay (recognizing the morning arrival while penalizing the unclosed shift). Managers and HR Admins can approve regularization requests up until the payroll batch transitions to `finalized`.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] Nightly auto-checkout sweep downgrades `attendance_entries.code_id` to `INC` for unclosed sessions.
- [ ] Home cockpit surfaces an incomplete punch alert prompting regularization.
- [ ] Submitting regularization advances through the standard manager approval chain.
- [ ] If unregularized by payroll finalization, `computePayslip` evaluates `INC` entries as a 0.5-day Loss of Pay deduction.
- [ ] Regularization remains unlocked for managers and HR until the payroll run status is `finalized`.
- [ ] Unit and integration tests verify the auto-checkout downgrade, regularization approval, and 0.5-day LOP payroll math.
