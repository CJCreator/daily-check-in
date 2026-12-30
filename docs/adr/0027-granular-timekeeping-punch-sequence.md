# 0027: Granular timekeeping punch sequence and work session rules

Date: 2026-09-25

We originally extended `work_sessions` for multi-punch days and correction workflows. Migration `0079_one_work_session_per_day.sql` reversed multi-punch back to one session per employee per day, and migration `0132_unconfirmed_day.sql` changed auto-closed sessions to Unconfirmed Days.

## Status

Accepted (multi-punch reversed by `0079_one_work_session_per_day.sql`; amended 2026-12-01)

## Context

The initial time-tracking schema allowed one check-in and check-out per employee per day via a unique constraint on `work_sessions(employee_id, date)`, with break intervals in `work_breaks`. We initially attempted to support split shifts and mid-day returns without creating a separate `punches` table.

## Original decision (superseded in part)

1. Migration `0049` added `punch_sequence`, `is_missing_punch`, `work_patterns`, and `work_session_corrections` to support multiple sessions per day and correction requests.
2. Direct edits and deletions on past `work_sessions` rows were blocked.
3. A daily sweep flagged unclosed sessions past shift end with `is_missing_punch = true`.

## Current rules (after `0079` and `0132`)

1. **One work session per day (`0079_one_work_session_per_day.sql`).**
   - `work_sessions(employee_id, date)` is unique again. Each employee has at most one work session per day.
   - A second check-in on the same day is refused, and a closed day stays closed. Split shifts and multiple punches per day are not supported.
   - Daily worked time is that single session's `worked_minutes`.
2. **Leave and clearing interactions.**
   - Checking in on a day with approved leave prompts for confirmation and then cancels the leave. A half-day leave on the other half does not collide.
   - Clearing today's attendance also closes today's open work session.
3. **Unconfirmed Days (`0132_unconfirmed_day.sql`).**
   - A work session closed automatically because the employee forgot to check out sets `work_sessions.is_missing_punch = true`.
   - The day is not converted to `INC`. It stays open as an Unconfirmed Day until the employee or someone with `attendance.correct` confirms it as `worked` (with actual times) or `absent`.
   - Payroll refuses to finalize while any Unconfirmed Day exists in the period.
4. **Unused `0049` schema.**
   - `work_session_corrections` was created in migration `0049` but is not used by the application (`src/` has no references to it).

## Consequences

- Timekeeping queries read one row per employee per day instead of summing multiple session sequences.
- Auto-closed sessions force explicit confirmation before payroll finalization instead of silent half-day deductions.

## Implementation status

- **Applied in:**
  - Migration `0049`: added `is_missing_punch`, `work_patterns`, punch columns, and the unused `work_session_corrections` table. (The seed statement had wrong column names and was repaired in place.)
  - Migration `0079_one_work_session_per_day.sql` (also consolidated in `0071_one_session_atomic_accrual_alumni_state.sql`): restored unique `(employee_id, date)` on `work_sessions`.
  - Migration `0132_unconfirmed_day.sql`: added `missing_punch_outcome`, `missing_punch_confirmed_by`, `missing_punch_confirmed_at`, and `missing_punch_note` to `work_sessions`, plus index `work_sessions_open_missing_punch_idx`.
- **Verified by:** `tests/unit/migration-payroll-treatments.test.ts` guards payroll treatment values written by migrations.
