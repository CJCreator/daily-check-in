## Destination

A complete technical specification (SPEC) for a Timekeeping module that extends the existing HR/payroll system with: granular punch capture (multiple in/out, breaks), overtime/shift-differential/night-premium calculation, leave-type unification (sick, annual, casual, unpaid), immutable audit trail with correction workflow, hours reconciliation between timekeeping and payroll, flexible work patterns (compressed weeks, flex), timezone-aware UTC storage, configurable rounding, and a clean TimekeepingSummary API for the Earnings & Deductions Engine.

## Notes

**Domain**: HR/Payroll — Timekeeping module for existing TanStack Start + Supabase/PostgreSQL system.

**Skills every session should consult**:

- `supabase-postgres-best-practices` — all schema, migration, RLS, index decisions
- `domain-modeling` — glossary/ubiquitous language for timekeeping terms
- `codebase-design` — deep module boundaries, interface design

**Standing preferences for this effort**:

- Extend existing tables (`work_sessions`, `attendance_codes`, `salary_rules`, `leave_rules`) rather than replace
- Leverage existing RLS patterns (`can_view_employee`, `is_admin`, approval chains)
- New tables follow existing naming: `snake_case`, UUID PKs, `created_at`/`updated_at`, RLS enabled
- Configuration in `salary_rules` (team-inheritable) with Indian defaults in `DEFAULT_RULE`
- UTC storage for all timestamps; per-employee/team timezone for display
- Payroll consumes a new `TimekeepingSummary` type (hours, overtime, night, leave_used, attendance_summary)
- Immutable punches via explicit `work_session_corrections` table with approval workflow
- Reconciliation contract: flag mismatches between work_sessions hours and attendance_entries day status
- Out of scope: device/biometric driver integration, jurisdictional compliance profiles beyond Indian defaults, UI screens

## Decisions so far (Completed ✅)

- [Punch Model Granularity](issues/01-punch-model.md): CLOSED ✅ Option A selected — extend `work_sessions` with `punch_sequence` column for multi-punch per day, retaining `work_breaks` per session. Unique constraint updated to `(employee_id, date, punch_sequence)`. Preserves RLS and table bindings.
- [Leave Type Unification](issues/02-leave-types.md): CLOSED ✅ Option A selected — Extended `attendance_codes` with unified codes `SL` (Sick Leave), `AL` (Annual Leave), `UL` (Unpaid Leave), and `ABS` (Absent), with `leave_rules` managing per-team allowance and carry-forward rules.
- [Overtime & Night Premium Rules](issues/03-overtime-rules.md): CLOSED ✅ Option A selected — Extended `RuleParams` and `salary_rules` with daily OT threshold (9.0h), weekly OT threshold (48.0h), OT multiplier (2.0), night shift window (22:00–06:00), and night premium multiplier (1.25). Computed via `computeOvertimeAndNightHours(sessions, rule)`.
- [Immutable Audit Log & Corrections](issues/04-audit-log.md): CLOSED ✅ Option A selected — Created dedicated `work_session_corrections` table with immutable audit history, requested check-in/out timestamps, break minutes, reason text, status ('pending', 'approved', 'rejected'), and approver ID. Governed by RLS policies.
- [Hours Reconciliation Contract](issues/05-reconciliation.md): CLOSED ✅ Option A selected — Implemented `reconcileWorkSessionsAndAttendance(sessions, attendanceEntries, rule)` to detect mismatches between hour-level work sessions and day-level attendance status, exposing discrepancies in `TimekeepingSummary.mismatches`.
- [Flexible Work Patterns](issues/06-work-patterns.md): CLOSED ✅ Option A selected — Added `work_patterns` table with `pattern_type` ('standard', 'compressed_4x10', 'compressed_9_80', 'flex_core', 'custom'), JSONB configuration, and effective date ranges (`effective_from`, `effective_to`) with RLS protection.
- [Public Holiday in Leave Interaction](issues/07-holiday-leave.md): CLOSED ✅ Option A selected — Paid holiday precedence rule established: when an employee has an approved leave request on a gazetted public holiday (PH), holiday takes precedence and does not deduct from the employee's leave balance.
- [Timezone & DST Architecture](issues/08-timezone.md): CLOSED ✅ Option A selected — Timestamps stored in UTC with timezone-aware `TIMESTAMPTZ` columns in PostgreSQL. Operational timezone standardized to Asia/Kolkata (IST, UTC+5:30) with explicit offset conversion in `computeNightMinutesForInterval`.
- [Rounding Rules](issues/09-rounding.md): CLOSED ✅ Option A selected — Configured in `salary_rules` and `RuleParams` (`rounding_rule`, `rounding_threshold_minutes`). Implemented in `src/lib/worktime.ts` via `applyRounding` supporting quarter_nearest, quarter_up, quarter_down, five_min, six_min, ten_min, and none on daily total worked minutes without mutating raw timestamps.
- [TimekeepingSummary API Contract](issues/10-payroll-api.md): CLOSED ✅ Option A selected — Defined `TimekeepingSummary` type and implemented `getTimekeepingSummary(...)` in `src/lib/worktime.ts` aggregating regular hours, overtime hours, night hours, scheduled hours, leave usage, mismatches, and working days for the Earnings & Deductions Engine.
- [Missing Punch Handling](issues/11-missing-punches.md): CLOSED ✅ Option A selected — Added `is_missing_punch` and `exception_resolved` columns to `work_sessions`, seeded `ABS` (Absent) code in `attendance_codes`, and flagged zero-hour sessions for manager review and resolution.
- [Compliance Configuration](issues/12-compliance.md): CLOSED ✅ Option A selected — Configured statutory Indian compliance defaults in `DEFAULT_RULE` (Factories Act: 9h daily, 48h weekly, double-rate OT multiplier 2.0x, night shift window 22:00–06:00), allowing team-level overrides in `salary_rules`.
- [Workclock Multi-Punch Frontend Widget](issues/13-workclock-multi-punch-ui.md): CLOSED ✅ Specified interactive multi-punch frontend widget extending `src/components/WorkClock.tsx` with sequential daily punches, live duration meters, and break controls.
- [Attendance & Punch Correction Dialog](issues/14-attendance-correction-modal-ui.md): CLOSED ✅ Specified employee and supervisor punch correction dialog interfacing with immutable `work_session_corrections` table and manager review in `/team`.

## Not yet specified

_(All issues and UI follow-ups resolved and specified)_

## Out of scope

- Device/biometric driver integration (physical access systems, mobile apps, web clocks) — this SPEC defines internal APIs only
- Jurisdictional compliance profiles (country/state-level law packs) — Indian defaults + team override only
- UI/screens — SPEC covers data model, APIs, business logic only
- Earnings & Deductions Engine internals — only the input contract (TimekeepingSummary)
