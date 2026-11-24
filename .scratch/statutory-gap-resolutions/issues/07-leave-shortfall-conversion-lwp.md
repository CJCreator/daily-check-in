# 07: Leave Shortfall Discretionary Conversion & Explicit LWP Splitting

**What to build:**
When an employee submits a leave request that exceeds their available balance (e.g., 4 days of Sick Leave with only 1 day available), approvers are presented with an explicit *"Convert balance shortfall to Loss of Pay"* checkbox. If checked and approved, the system automatically splits the request: funded days are created as approved paid leave (e.g., 1 day `SL`), and the unbacked shortfall days are created as approved `LWP` (Leave Without Pay). This eliminates unroutable emergency requests while guaranteeing statutory transparency across attendance registers and payroll.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] Leave approval UI displays balance shortfall warnings with a *"Convert balance shortfall to Loss of Pay"* toggle for approvers.
- [ ] Approval handler splits the request into approved paid leave for available balance and approved `LWP` for excess days.
- [ ] `attendance_entries` records the distinct codes (`SL` vs `LWP`) on the respective dates.
- [ ] `computePayslip` evaluates `LWP` entries as Loss of Pay deductions without requiring manual adjustments.
- [ ] If the leave is canceled or withdrawn, only the paid leave balance is restored to the leave pool.
- [ ] Unit tests verify shortfall detection, record splitting, audit logging, and balance restoration.
