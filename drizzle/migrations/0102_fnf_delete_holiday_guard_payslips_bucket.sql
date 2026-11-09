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
-- DB-25: the payslips bucket was used by the app and by 0010/0017 policies but no migration created
--        it, so a fresh database lacked it. It is created here: private, PDF only, same size cap as
--        employee-documents (0090). The app uploads {employee_id}/{payroll_run_id}.pdf as
--        application/pdf (src/lib/payroll.functions.ts).
--
-- Only function bodies are replaced and one bucket is inserted. No table, column or row is dropped
-- or deleted. The triggers from 0018 and 0019 keep their existing bindings.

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
BEGIN
  SELECT COUNT(*) INTO v_run_count
  FROM public.payroll_runs
  WHERE OLD.date >= period_start
    AND OLD.date <= period_end
    AND status IN ('finalized', 'published');

  IF v_run_count > 0 THEN
    RAISE EXCEPTION 'Cannot delete or alter holiday on % because a payroll run covers this period. Delete or finalize the payroll run first.', OLD.date;
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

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
