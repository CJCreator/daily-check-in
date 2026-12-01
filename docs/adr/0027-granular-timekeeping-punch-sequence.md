# 0027. Granular Timekeeping Punch Sequence and Immutable Correction Workflows

Date: 2026-09-25

## Status

Accepted

## Context

The initial attendance time-tracking model assumed a single check-in and check-out per employee per day, enforced by a unique constraint on `work_sessions(employee_id, date)`. While break intervals were supported via child table `work_breaks`, real operational scenarios require:

1. Multi-punch capability per day (split shifts, mid-day offsite travel, partial returns).
2. Preservation of existing UI (`WorkClock.tsx`) and database bindings without breaking existing client queries.
3. Strict immutability of time-tracking records: punches cannot be deleted or directly updated once posted.
4. Formal manager correction workflows for missing or erroneous punches.

## Decision

1. **Option A Punch Model Granularity**:
   - Extend `public.work_sessions` with a `punch_sequence INTEGER NOT NULL DEFAULT 1` column.
   - Replace the legacy unique constraint `(employee_id, date)` with `(employee_id, date, punch_sequence)`.
   - Each punch entry represents a distinct work interval. `work_breaks` rows remain bound to their specific `session_id`.
   - Aggregation functions (`getTimekeepingSummary`) sum `worked_minutes` across all session sequences for an employee on a given date to determine total daily worked hours.

2. **Immutable Audit Trail & Punch Correction Workflow**:
   - Direct updates and deletions on past `work_sessions` rows are prohibited.
   - Any modification (missed punch, incorrect clock-in/out) must be submitted via `public.work_session_corrections` (`session_id`, `requested_check_in`, `requested_check_out`, `reason`, `approver_id`, `status`).
   - Approved corrections update the session while capturing an immutable before/after snapshot in `audit_logs`.

3. **Missing Punch Automation**:
   - A daily `pg_cron` sweep detects unclosed sessions past the daily shift end.
   - Unresolved sessions are flagged with `is_missing_punch = true` and auto-generate an exception alert to the employee and manager.

## Consequences

### Positive

- Minimizes migration risk by extending the battle-tested `work_sessions` structure rather than introducing a redundant `punches` table.
- Enables split shifts and granular multi-punch tracking while maintaining backwards compatibility for existing single-punch queries.
- Guarantees wage-and-hour compliance auditability through immutable correction logs.

### Negative / Trade-offs

- Queries calculating daily worked time must perform a `SUM(worked_minutes) GROUP BY employee_id, date` instead of reading a single row.
- `WorkClock.tsx` widget UI requires updating to render multiple punch intervals within the current shift view.

## Implementation status (2026-09-29)

- **Applied in:** migration 0049 (`work_session_corrections`, `work_patterns`, punch columns). From-scratch replay of migrations 0000 to 0059 succeeds (`tests/integration/apply-migrations.test.ts`). Whether it is applied in production is confirmed only by `scripts/verify-production.sql`.
- **Verified by:** Migration 0049 could not be applied as first written (wrong column names in its attendance-code seed); it was repaired in place (N1) and `tests/unit/migration-payroll-treatments.test.ts` guards the treatment values it and later migrations write.

## Amendment (2026-12-01): one Work Session per day

The multi-punch model above is not in use. Migration 0079 made `work_sessions(employee_id, date)` unique again, so each employee has at most one Work Session per day. A second check-in on the same day is refused, and a closed day stays closed. Split shifts and several punches a day are not supported. Daily worked time is the one session's `worked_minutes`.

Related rules for the Work Clock:

- Check-in on a day with approved leave asks for confirmation and then cancels the leave, the same as Start Day. A half-day leave on the other half does not collide.
- Clearing today's attendance also closes today's open Work Session.
