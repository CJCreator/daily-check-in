-- 0132: Unconfirmed Day (CONTEXT.md).
--
-- A Work Session closed automatically because the employee forgot to log out sets
-- work_sessions.is_missing_punch (that column exists since 0049). The day is no longer turned into
-- INC (a silent half-day); it stays open until the employee, or someone with attendance.correct
-- over them, confirms it as worked (with the actual times) or absent. Payroll refuses to finalize
-- while any open day is in the period.
--
-- This migration only records how each day was confirmed. Before it runs, confirming still works
-- and the outcome is kept in the audit log only. No new table, so no new RLS; work_sessions keeps
-- its existing policies and every write here goes through the server with the service role.
-- Re-running this file is a no-op.
--
-- Rollback:
--   DROP INDEX IF EXISTS public.work_sessions_open_missing_punch_idx;
--   ALTER TABLE public.work_sessions
--     DROP CONSTRAINT IF EXISTS work_sessions_missing_punch_outcome_check,
--     DROP COLUMN IF EXISTS missing_punch_outcome,
--     DROP COLUMN IF EXISTS missing_punch_confirmed_by,
--     DROP COLUMN IF EXISTS missing_punch_confirmed_at,
--     DROP COLUMN IF EXISTS missing_punch_note;

ALTER TABLE public.work_sessions
  ADD COLUMN IF NOT EXISTS missing_punch_outcome text,
  ADD COLUMN IF NOT EXISTS missing_punch_confirmed_by uuid REFERENCES auth.users (id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS missing_punch_confirmed_at timestamptz,
  ADD COLUMN IF NOT EXISTS missing_punch_note text;

DO $$
BEGIN
  ALTER TABLE public.work_sessions
    ADD CONSTRAINT work_sessions_missing_punch_outcome_check
    CHECK (missing_punch_outcome IS NULL OR missing_punch_outcome IN ('worked', 'absent'));
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

-- Open Unconfirmed Days are read by the approvals inbox and by payroll finalize.
CREATE INDEX IF NOT EXISTS work_sessions_open_missing_punch_idx
  ON public.work_sessions (date, employee_id)
  WHERE is_missing_punch;
