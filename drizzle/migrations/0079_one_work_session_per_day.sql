-- -----------------------------------------------------------------------------
-- 0079. One work session per employee per day (decision D5, bug L7).
--
-- 0025 created UNIQUE (employee_id, date), which Postgres names
-- work_sessions_employee_id_date_key. 0049 (multi-punch) tried to drop
-- "work_sessions_employee_date_unique", a name that does not exist, so the
-- original constraint survived and the second session of a day always failed.
-- 0049 also added UNIQUE (employee_id, date, punch_sequence), which is removed here.
--
-- punch_sequence and the other 0049 columns are kept: approvals.functions.ts still
-- writes punch_sequence, and dropping the column would break that path.
--
-- This migration refuses to run if any employee has more than one session on a
-- day. It does not delete or merge rows: resolve the duplicates by hand first.
-- -----------------------------------------------------------------------------

DO $$
DECLARE
  v_dupes integer;
BEGIN
  SELECT count(*) INTO v_dupes
  FROM (
    SELECT employee_id, date
    FROM public.work_sessions
    GROUP BY employee_id, date
    HAVING count(*) > 1
  ) d;

  IF v_dupes > 0 THEN
    RAISE EXCEPTION
      '0079 stopped: % employee/day pair(s) in public.work_sessions have more than one session. Merge or delete the extra rows by hand, then re-run the migration.',
      v_dupes;
  END IF;
END $$;

-- The multi-punch unique key goes first, so the single-day key is the only one left.
ALTER TABLE public.work_sessions
  DROP CONSTRAINT IF EXISTS work_sessions_employee_date_punch_unique;

-- Add UNIQUE (employee_id, date) only when no unique key on exactly those columns
-- exists yet. 0025's key normally still does, under its auto-generated name.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint c
    WHERE c.conrelid = 'public.work_sessions'::regclass
      AND c.contype = 'u'
      AND (
        SELECT array_agg(a.attname::text ORDER BY a.attname::text)
        FROM unnest(c.conkey) AS k(attnum)
        JOIN pg_attribute a
          ON a.attrelid = c.conrelid AND a.attnum = k.attnum
      ) = ARRAY['date', 'employee_id']
  ) THEN
    ALTER TABLE public.work_sessions
      ADD CONSTRAINT work_sessions_employee_date_key UNIQUE (employee_id, date);
  END IF;
END $$;
