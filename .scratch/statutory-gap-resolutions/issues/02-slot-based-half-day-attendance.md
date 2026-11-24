# 02: Slot-Based Half-Day Attendance (first_half / second_half)

**What to build:**
The attendance data model and check-in workflows are updated to support slots (`full_day`, `first_half`, `second_half`). This allows an employee to work a half-day in the office (0.5 Present) and take approved leave (e.g., 0.5 Half Casual Leave `HCL`) for the second half of the day without encountering database duplicate key collisions. The Home cockpit, leave application forms, and monthly attendance grids display both halves of the calendar date clearly.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] Database schema and unique constraint on `attendance_entries` support `(employee_id, date, slot)`.
- [ ] 1-Tap Home Hero check-in allows selecting or defaulting slot (`full_day` vs half-day session).
- [ ] Leave application validation allows applying for `first_half` or `second_half` on dates that already contain an opposite-half punch.
- [ ] Monthly attendance report and daily rosters render both half-day slots within the day cell.
- [ ] `computePayslip` sums weights across slots accurately without double-counting or dropping half-days.
- [ ] Unit tests verify composite half-day attendance creation, conflict checking, and payroll summation.
