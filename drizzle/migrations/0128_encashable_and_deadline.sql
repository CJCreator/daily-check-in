-- 0128: Encashable Leave Types, a separate notice-pay divisor, the Final Dues Deadline, and a
-- second settlement after a Rehire (wave 4, item 2).
--
--   1. attendance_codes.is_encashable: only balances of these codes are paid out in a Full & Final
--      Settlement (CONTEXT.md: Encashable Leave Type). Backfill: privilege / earned leave codes
--      (short code PL or EL, or a label containing "privilege" or "earned") are encashable;
--      everything else, including Casual and Sick Leave, is not. Comp-Off is never encashable.
--      HR can change the flag per code afterwards.
--      THIS CHANGES PAYOUTS FROM THE DAY IT RUNS: draft settlements that included casual or sick
--      leave balances will show a lower encashment and must be re-drafted before finalising (the
--      finalise step refuses a draft whose figures no longer match).
--   2. fnf_settings.notice_divisor: the divisor for the notice-pay (Notice Buyout) recovery, its own
--      setting. NULL means "same as encashment_divisor", which is how it worked until now.
--   3. fnf_settlements.final_dues_deadline: Exit Date plus 2 working days (holidays and week-offs
--      skipped), written by the server when the exit is recorded. NULL for older rows; the server
--      then works it out when it is needed.
--   4. One settlement per employee becomes one UNFINALISED settlement per employee, so a rehired
--      person can be offboarded again while their finalised settlement from the earlier exit stays
--      as it is.
--
-- No new table, so no new RLS policy; RLS stays enabled on all three tables. New columns follow the
-- existing table grants.
--
-- Before this runs the server reads codes without the flag (all leave but Comp-Off is paid, as
-- before), uses the encashment divisor for notice pay, computes the deadline instead of storing it,
-- and refuses a second exit for a rehired person with a message saying this update is needed.
--
-- Re-running this file is a no-op.
--
-- Rollback (only while no employee has two settlements):
--   DROP INDEX IF EXISTS public.fnf_settlements_one_open_per_employee;
--   ALTER TABLE public.fnf_settlements
--     ADD CONSTRAINT unique_active_fnf_per_employee UNIQUE (employee_id);
--   ALTER TABLE public.fnf_settlements DROP COLUMN IF EXISTS final_dues_deadline;
--   ALTER TABLE public.fnf_settings DROP COLUMN IF EXISTS notice_divisor;
--   ALTER TABLE public.attendance_codes DROP COLUMN IF EXISTS is_encashable;

-- 1. Encashable Leave Type ----------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'attendance_codes'
      AND column_name = 'is_encashable'
  ) THEN
    ALTER TABLE public.attendance_codes
      ADD COLUMN is_encashable boolean NOT NULL DEFAULT false;

    -- Backfill once, only when the column is first added.
    UPDATE public.attendance_codes
    SET is_encashable = true
    WHERE (
        upper(short_code) IN ('PL', 'EL')
        OR label ILIKE '%privilege%'
        OR label ILIKE '%earned%'
      )
      AND upper(short_code) <> 'CCL'
      AND NOT coalesce(is_comp_off_credit_target, false);
  END IF;
END
$$;

COMMENT ON COLUMN public.attendance_codes.is_encashable IS
  'Encashable Leave Type: the balance is paid in cash at exit (Full & Final Settlement). Comp-Off never is.';

-- 2. Notice-pay divisor ---------------------------------------------------------------------
ALTER TABLE public.fnf_settings
  ADD COLUMN IF NOT EXISTS notice_divisor text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'fnf_settings_notice_divisor_check'
      AND conrelid = 'public.fnf_settings'::regclass
  ) THEN
    ALTER TABLE public.fnf_settings
      ADD CONSTRAINT fnf_settings_notice_divisor_check
      CHECK (notice_divisor IS NULL
        OR notice_divisor IN ('standard_days', 'calendar_days', 'fixed_30_days'));
  END IF;
END
$$;

COMMENT ON COLUMN public.fnf_settings.notice_divisor IS
  'Divisor for the notice-pay recovery. NULL means the same as encashment_divisor.';

-- 3. Final Dues Deadline --------------------------------------------------------------------
ALTER TABLE public.fnf_settlements
  ADD COLUMN IF NOT EXISTS final_dues_deadline date;

COMMENT ON COLUMN public.fnf_settlements.final_dues_deadline IS
  'Final Dues Deadline: Exit Date plus 2 working days (IST, holidays and week-offs skipped). Overdue when unpaid after it.';

-- 4. One unfinalised settlement per employee ------------------------------------------------
ALTER TABLE public.fnf_settlements
  DROP CONSTRAINT IF EXISTS unique_active_fnf_per_employee;

CREATE UNIQUE INDEX IF NOT EXISTS fnf_settlements_one_open_per_employee
  ON public.fnf_settlements (employee_id)
  WHERE status <> 'settled';

CREATE INDEX IF NOT EXISTS fnf_settlements_employee_idx
  ON public.fnf_settlements (employee_id);
