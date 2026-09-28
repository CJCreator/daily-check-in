# Special Employment States

> **Label:** `wayfinder:grilling`  
> **Parent:** Employee Master Data Spec - Wayfinder Map  
> **Status:** Closed ✅  
> **Decision:** Extended `status` enum on `employees` to support: `active`, `notice_period`, `clearance_pending`, `settled_and_archived`, `lwop`, `suspended`, `sabbatical`, `garden_leave`. Attendance triggers block self-punching for inactive/suspended/LWOP states; payroll proration zeros out payable days for unpaid states while garden leave and notice period pay full base compensation.

---

## Question

Model special employment states and their payroll/attendance impact:

**States to model:**

1. **Leave Without Pay (LWP)** — approved extended leave beyond balance; no payable days, no accruals
2. **Suspension** — disciplinary; attendance locked, no payable days, may accrue leave depending on policy
3. **Long-Term Disability (LTD)** — medical; reduced payable days, statutory protections, insurance integration
4. **Notice Period** — resignation submitted; full payable days, offboarding workflow active
5. **Garden Leave** — notice period but not working; full pay, no attendance expected
6. **Sabbatical** — approved extended break; unpaid, role held, benefits may continue

**Decisions:**

- **State machine**: Single `employment_status` enum vs. separate `employment_state` table with effective dates
- **Transitions**: Allowed transitions (active → notice_period → clearance_pending → settled_and_archived; active ↔ LWP; active → suspension → active/terminated)
- **Payroll impact per state**:
  - Payable days calculation (full / prorated / zero)
  - Statutory deductions (PF/ESI on reduced wages?)
  - Leave accrual (continues / pauses / pro-rata)
  - Bonus/allowance eligibility
- **Attendance**:
  - LWP/Suspension/LTD: Self check-in disabled; manager override only
  - Notice period: Self check-in enabled until LWD
  - Garden leave: Self check-in disabled; marked as "Garden Leave" automatically
- **Approval chain**: State changes require HR/Admin approval; audit trail mandatory
- **Integration**: Offboarding lifecycle states from CONTEXT.md (`notice_period`, `clearance_pending`, `settlement_drafted`, `settled_and_archived`)
- **Re-entry**: LWP/Suspension/LTD → active transition rules
