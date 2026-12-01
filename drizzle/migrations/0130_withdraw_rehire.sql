-- 0130: Rehire records a new period of service (CONTEXT.md: Rehire, Resignation Withdrawal).
--
-- employees.service_start_date  first day of the current period of service. NULL means the
--                               person has served one unbroken period from join_date. A Rehire
--                               sets it to the new start date; join_date keeps the first day the
--                               person ever joined. Gratuity and tenure for the current stint
--                               should count from coalesce(service_start_date, join_date)
--                               (currentServiceStartDate in src/lib/onboarding.server.ts).
-- employees.rehired_at          when the most recent Rehire was recorded.
--
-- Rehire reuses the original employee row, so the unique index on lower(email) (0100) never
-- blocks it and is left unchanged. Resignation Withdrawal needs no schema change: it removes the
-- draft settlement and its clearance checkpoints, which the existing lock (0019, 0102) already
-- allows for anything not yet settled.
--
-- No new table, so no new RLS policy. The two columns are read and written only by service-role
-- server functions after an HR permission check. They are deliberately NOT granted to the
-- browser role (`authenticated` reads public.employees column by column, see 0113), so browser
-- reads are unchanged.
--
-- Before this runs, withdrawal works as normal and rehire is refused with a message saying this
-- database update has to be applied first.
--
-- Rollback:
--   ALTER TABLE public.employees DROP COLUMN IF EXISTS rehired_at;
--   ALTER TABLE public.employees DROP COLUMN IF EXISTS service_start_date;

ALTER TABLE public.employees
  ADD COLUMN IF NOT EXISTS service_start_date date;

ALTER TABLE public.employees
  ADD COLUMN IF NOT EXISTS rehired_at timestamptz;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'employees_service_start_after_join'
      AND conrelid = 'public.employees'::regclass
  ) THEN
    ALTER TABLE public.employees
      ADD CONSTRAINT employees_service_start_after_join
      CHECK (service_start_date IS NULL OR service_start_date >= join_date);
  END IF;
END
$$;

COMMENT ON COLUMN public.employees.service_start_date IS
  'First day of the current period of service after a Rehire. NULL means join_date.';
COMMENT ON COLUMN public.employees.rehired_at IS
  'When the most recent Rehire was recorded.';
