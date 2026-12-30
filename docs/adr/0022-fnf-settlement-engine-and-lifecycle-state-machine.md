# 0022: Full and Final settlement engine and lifecycle state machine

Date: 2026-09-16

We isolated Full and Final (F&F) settlements from monthly payroll runs in `fnf_settlements` and modeled employee exit as a 6-stage state machine on `employees.offboarding_status`.

## Status

Accepted

## Context

Exiting employees need mid-period salary settlement, leave encashment, statutory gratuity, and notice reconciliation. Payment of Wages laws require final dues soon after the Last Working Day (LWD), often within 2 working days.

Previously, `employees.exit_date` existed, but mid-period calculations ran inside the monthly `payroll_runs` batch:

1. Waiting for month-end payroll violates disbursement deadlines.
2. Running monthly payroll early for one exit disrupts ongoing attendance and reporting.
3. Exiting employees had no lifecycle gate after LWD to block check-ins or new leave requests.

## Decision

1. **Dedicated `fnf_settlements` entity.** Track each F&F settlement in `fnf_settlements`, separate from monthly `payroll_runs`. HR can draft, review, and finalize an exit immediately after LWD without touching monthly payroll.
2. **6-stage offboarding lifecycle state machine.** Track status on `employees.offboarding_status`:
   - `active`: Standard employment with full attendance, leave, and team access.
   - `notice_period`: Resignation recorded and LWD set. Check-in and leave remain active.
   - `clearance_pending`: LWD reached. Attendance check-in stops. Departmental clearances open.
   - `settlement_drafted`: Clearances reviewed. Prorated salary, encashment, notice recovery, and gratuity are computed in a draft settlement.
   - `alumni`: Settlement finalized. Access narrows to the read-only Alumni Vault until `employees.alumni_access_until` expires (added by migration `0081_alumni_state.sql`; see ADR 0025).
   - `settled_and_archived`: Alumni window ended. Supabase sign-in is banned and the record is archived.
3. **Pending leave and attendance reconciliation.**
   - Pending leave requests for dates on or before LWD must be approved or rejected before finalization.
   - Pending leave requests for dates after LWD are cancelled with status `withdrawn_due_to_exit`.
   - Unmarked calendar days between period start and LWD count as LOP unless covered by approved leave, a holiday, or a scheduled week-off.
4. **Guards and operational rules.**
   - Second-person confirmation and no-self-settle checks prevent an employee from preparing or confirming their own exit (migrations `0084_fnf_second_person.sql` and `0140_fnf_no_self_settle.sql`).
   - Finalization runs atomically in one database function (migration `0127_fnf_finalize_atomic.sql`).
   - Only encashable leave codes are paid out, and `fnf_settlements.final_dues_deadline` records LWD plus 2 working days (migration `0128_encashable_and_deadline.sql`).
   - Resignation withdrawal clears draft settlements and clearances; rehire starts a new service period using `service_start_date` while keeping `join_date` (migration `0130_withdraw_rehire.sql`).
   - A daily `pg_cron` job flags overdue settlements (migration `0139_fnf_overdue_schedule.sql`).

## Consequences

### Positive

- F&F settlements meet disbursement deadlines without running monthly payroll early.
- Lifecycle states stop departing employees from marking attendance after LWD.
- Atomic finalization and second-person checks reduce partial writes and self-approval risk.

### Trade-offs

- The application maintains separate settlement tables and UI alongside monthly payroll runs.

## Implementation status

- **Applied in:**
  - Migration `0019`: `fnf_settlements` and `fnf_clearances`.
  - Migration `0042`: lifecycle checks and work-session lockout.
  - Migration `0057`: automatic `notice_period` to `clearance_pending` transition (`src/lib/offboarding.server.ts`).
  - Migration `0081_alumni_state.sql`: added `alumni` stage between `settlement_drafted` and `settled_and_archived`.
  - Migration `0084_fnf_second_person.sql` and `0140_fnf_no_self_settle.sql`: second-person confirmation and no self-settle guard.
  - Migration `0127_fnf_finalize_atomic.sql`: atomic finalization RPC.
  - Migration `0128_encashable_and_deadline.sql`: `attendance_codes.is_encashable`, `fnf_settings.notice_divisor`, `fnf_settlements.final_dues_deadline`, and one unfinalized settlement per employee.
  - Migration `0130_withdraw_rehire.sql`: resignation withdrawal and rehire (`employees.service_start_date`, `employees.rehired_at`).
  - Migration `0139_fnf_overdue_schedule.sql`: daily overdue F&F alert schedule (`/api/public/cron/fnf-overdue`).
- **Verified by:** `tests/unit/fnf*.test.ts` and `tests/unit/offboarding-advance.test.ts`.
- **Caveat:** Drafting is allowed while clearances remain pending so HR can preview totals. Finalization is refused in `src/lib/fnf.functions.ts` while any clearance is pending.
