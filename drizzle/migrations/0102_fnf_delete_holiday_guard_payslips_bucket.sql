-- 0102: F&F DELETE trigger returns OLD; holiday guard filters finalized/published and sets
-- search_path; payslips bucket created.
--
-- DB-06: check_fnf_settlement_lock (0019) returned NEW on every call. On DELETE NEW is NULL, so the
--        row was silently kept and DELETE reported 0 rows. It now returns OLD on DELETE and NEW on
--        UPDATE. Settled records are still refused on both.
-- DB-33: check_company_holiday_payroll_lock (0018) blocked a holiday edit while ANY payroll run,
--        including a draft, covered the date. It now counts only finalized or published runs,
--        which are the only ones payroll treats as locked (see 0013, 0024, 0030). On UPDATE it
--        returns NEW, so an allowed edit is actually stored. Returning OLD silently discarded it.
-- REM-038 (F1): the guard now refuses when EITHER the old date or the new date falls inside a
--        finalized or published run, so a holiday cannot be moved into a locked period. The trigger
--        fires on every UPDATE, not only UPDATE OF date, so a location-only edit is also covered.
--        Payroll runs are company-wide (no team or location scope), so the check is overlap-only:
--        a run covering a date locks that date for every location. Holidays outside every locked
--        period behave as before.
-- DB-25: the payslips bucket was used by the app and by 0010/0017 policies but no migration created
--        it, so a fresh database lacked it. It is created here: private, PDF only, same size cap as
--        employee-documents (0090). The app uploads {employee_id}/{payroll_run_id}.pdf as
--        application/pdf (src/lib/payroll.functions.ts).
--        REM-038 (F3): the insert uses ON CONFLICT DO NOTHING, which leaves an existing
--        payslips bucket unchanged. If one already exists with different settings, this
--        migration does not correct it.
--        scripts/verify-production.sql row A32 is the control for that drift.
--
-- This migration was unreleased when REM-038 edited it in place. No other migration was changed.
-- Only function bodies are replaced, one trigger is rebound and one bucket is inserted. No table,
-- column or row is dropped or deleted. The F&F trigger from 0019 keeps its binding.

-- -----------------------------------------------------------------------------
-- 1. F&F settlement lock: DELETE returns OLD, UPDATE returns NEW
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.check_fnf_settlement_lock()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF OLD.status = 'settled' THEN
    RAISE EXCEPTION 'Settled F&F separation records are permanently locked and cannot be modified or deleted.';
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

-- -----------------------------------------------------------------------------
-- 2. Holiday payroll guard: only finalized or published runs lock a holiday date
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.check_company_holiday_payroll_lock()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_run_count INT;
  v_new_date DATE := NULL;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    v_new_date := NEW.date;
  END IF;

  -- Refuse when the old date or the new date is inside a finalized or published run.
  SELECT COUNT(*) INTO v_run_count
  FROM public.payroll_runs
  WHERE status IN ('finalized', 'published')
    AND (
      (OLD.date >= period_start AND OLD.date <= period_end)
      OR (v_new_date IS NOT NULL AND v_new_date >= period_start AND v_new_date <= period_end)
    );

  IF v_run_count > 0 THEN
    RAISE EXCEPTION 'Cannot delete or alter holiday on % because a finalized or published payroll run covers this date (the old or the new date). Delete or finalize the payroll run first.', OLD.date;
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

-- Rebind the guard so it fires on every UPDATE (REM-038 F1a). Replaces the 0018 binding,
-- which fired only on UPDATE OF date and so missed location-only edits.
DROP TRIGGER IF EXISTS company_holidays_payroll_guard ON public.company_holidays;
CREATE TRIGGER company_holidays_payroll_guard
  BEFORE DELETE OR UPDATE ON public.company_holidays
  FOR EACH ROW EXECUTE FUNCTION public.check_company_holiday_payroll_lock();

-- -----------------------------------------------------------------------------
-- 3. payslips storage bucket (private, PDF only)
-- -----------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'payslips',
  'payslips',
  false,
  10485760,
  ARRAY['application/pdf']::text[]
)
ON CONFLICT (id) DO NOTHING;
